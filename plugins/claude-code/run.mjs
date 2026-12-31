import{createRequire as __cmRequire}from"node:module";if(typeof process.getBuiltinModule!=="function")process.getBuiltinModule=(id)=>__cmRequire(import.meta.url)(id);

// src/entries/run.ts
import { basename as basename3 } from "node:path";

// src/core/contracts/constants.ts
import { constants as BUFFER_LIMITS } from "node:buffer";
var SERVER_KEY = "context-mode";
var TOOL_ORDER = Object.freeze(["ctx_execute", "ctx_batch", "ctx_index", "ctx_search", "ctx_resume", "ctx_stats", "ctx_doctor", "ctx_upgrade", "ctx_purge"]);
function prefixToolNames(text, prefix) {
  if (prefix === "") return text;
  let out = text;
  for (const name of TOOL_ORDER) out = out.split(name).join(prefix + name);
  return out;
}
var OUTPUT_CAP = 16384;
var INDEX_WRITE_CHUNK = 1048576;
var RANGE_READ_TOOLS = Object.freeze(["Read", "view"]);
var READ_RANGE_KEYS = Object.freeze(["offset", "limit", "view_range"]);
var SKILL_LOAD_TOOLS = Object.freeze(["Skill"]);
var OUTPUT_INCOMPLETE_LINE = "output incomplete";
function JOB_RUNNING_LINE(jobId) {
  return "running: job " + jobId;
}
function SEARCH_TWIN_CALL(searchPath, handle, terms, projectDir) {
  return "node " + shellWord(searchPath) + " " + handle + " " + shellWord(terms) + " " + shellWord(projectDir);
}
function shellWord(s) {
  return "'" + s.split("'").join("'\\''") + "'";
}
var MAX_CHUNK_BYTES = 4096;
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
var SOURCE_HANDLE_MAX_DIGITS = 10;
var EXEC_TIMEOUT_MS = 6e5;
var COLLECT_MAX_BYTES = BUFFER_LIMITS.MAX_STRING_LENGTH;
var KILL_GRACE_MS = 1e3;
var PIPE_EOF_GRACE_MS = 250;
var PIPE_DRAIN_MAX_MS = 2e3;
var DB_TIMEOUT_MS = 5e3;
var JOURNAL_REPLY_WAIT_MS = 2 * DB_TIMEOUT_MS;
var SPOOL_CLAIM_ABANDONED_MS = 10 * 60 * 1e3;
var SPOOL_PIECE_BYTES = INDEX_WRITE_CHUNK / 8;
var HOOK_EXIT_WAL_MAX_BYTES = 64 * 1024 * 1024;
var DB_WAL_SUFFIX = "-wal";
var DB_SHM_SUFFIX = "-shm";
var DB_TMP_SUFFIX = ".tmp";
var DB_LINK_DENIED_CODES = ["EACCES", "EPERM", "ENOSYS", "ENOTSUP", "EOPNOTSUPP"];
var DB_PUBLISH_CLAIM_SUFFIX = ".publish";
var DB_CLAIM_BUSY_CODES = ["EEXIST", "EPERM"];
var DB_PUBLISH_POLL_MS = 5;
var SQLITE_PRIMARY_CODE_MASK = 255;
var SQLITE_CORRUPT_CODE = 11;
var SQLITE_NOTADB_CODE = 26;
var HOOK_TIMEOUT_MS = 5e3;
var IN_PROCESS_TIMEOUT_MS = 0;
var PROJECT_KEY_HEX_LEN = 16;
var CHUNK_SPAN_SCAN_SHARE = 4;
var SCHEMA_VERSION = 12;
var PROJECTS_DIR_NAME = "projects";
var DB_FILE_NAME = "context.db";
var GIT_DIR_NAME = ".git";
var GIT_WORKTREE_LINE_PREFIX = "worktree ";
var GIT_BARE_LINE = "bare";
var GITDIR_FILE_PREFIX = "gitdir: ";
var GIT_COMMONDIR_FILE = "commondir";
var GIT_HEAD_FILE = "HEAD";
var WORKSPACE_FOLDER_FLAG = "--workspace-folder";
var EXEC_LANGUAGES = Object.freeze(["shell", "powershell", "javascript", "typescript", "python"]);
var SHELL_FAMILY = Object.freeze(["sh", "bash", "zsh", "dash", "ksh", "fish"]);
var PATHEXT_DEFAULT = ".COM;.EXE;.BAT;.CMD";
var WIN_APP_ALIAS_DIR = "windowsapps";
var APP_ALIAS_PROBE_TIMEOUT_MS = 5e3;
var SOURCE_LABEL_MAX_CHARS = 80;
var PLAIN_OUTPUT_ENV = Object.freeze({ NO_COLOR: "1", FORCE_COLOR: "0" });
var RUN_USAGE_LINE = "Usage: run.mjs <base64>";
var SEARCH_USAGE_LINE = "Usage: search.mjs <source-id> <terms> [project-dir] [offset]";
var RUN_FAIL_EXIT = 1;
var RUN_TIMEOUT_EXIT = 124;
var RUN_LABEL_PREFIX = "run.mjs:";
var RUN_MORE_PREFIX = "more: node ";
var SEARCH_WRAPPER_FILE = "search.mjs";
var RUN_WRAPPER_AGENT = "claude-code";
var RUN_SESSION_PREFIX = "mcp:";
var HOST_SESSION_ENV = Object.freeze({ "claude-code": "CLAUDE_CODE_SESSION_ID" });
var HOST_SESSION_META = Object.freeze({ zcode: "session_id" });
var HOST_MESSAGE_TAGS = Object.freeze({
  "claude-code": Object.freeze(["task-notification", "agent-message", "cross-session-message", "system-reminder", "system-note", "relay", "wake"])
});
var HOST_PID_ENV = Object.freeze({ "claude-code": "CLAUDE_PID" });
var NODE_MIN = "24.15.0";
var DATA_ROOT = "~/.context-mode";
var DATA_DIR_ENV = "CONTEXT_MODE_DATA_DIR";
var REQUIRE_SECURITY_ENV = "CONTEXT_MODE_REQUIRE_SECURITY";
var AGENT_FILE_EXT = ".md";
var PROJECT_PLUGIN_SCOPES = Object.freeze(["local", "project"]);
var PLUGIN_SCOPE_RANK = Object.freeze({ local: 0, project: 1, user: 2, managed: 2 });
var MCP_SERVER_TOOL_PREFIX = "mcp__";
var SCRIPT_CALL_ID_PREFIXES = Object.freeze(["repl_", "toolu_cc_"]);
var MCP_HINT_EVERY_DEFAULT = 10;
function readHintEvery(raw) {
  if (raw === void 0 || raw.trim() === "") return MCP_HINT_EVERY_DEFAULT;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : MCP_HINT_EVERY_DEFAULT;
}
var MCP_HINT_EVERY = readHintEvery(process.env.CTX_MCP_HINT_EVERY);
var MAX_NEST_DEPTH = 32;
var SHARED_SKILLS_DIR = Object.freeze([".agents", "skills"]);
var DENY_PREFIX = "context-mode: ";
var DENY_WHAT = Object.freeze({
  curl: "This curl/wget call",
  http: "This inline HTTP call",
  build: "This build command",
  webfetch: "WebFetch"
});
var DENY_WHAT_SUFFIX = " sends its body into the conversation.";
var DENY_RUN_HERE_LINE = "Run it here instead; the full output is indexed and only the part that matches your intent comes back.";
var DENY_TOOL_LABEL = "Tool: ";
var DENY_INTENT_DEFAULT = "state what you need";
var DENY_EXEC_TOOL = "ctx_execute";
var ROUTE_TOOLS = Object.freeze(["ctx_search", DENY_EXEC_TOOL]);
var DENY_WEBFETCH_TOOLS = Object.freeze(["ctx_index", "ctx_search"]);
var USER_DENY_REASON_PREFIX = "Blocked by security policy: matches deny pattern ";
var USER_ASK_REASON_PREFIX = "context-mode: this call matches your ask rule ";
var POLICY_UNREADABLE_LINE = "context-mode: your deny rules could not be read. Fix: run ctx_doctor.";
var PARSE_ERROR_DENY_LINE = "context-mode: could not parse this command; it may be blocked by your own rules. Run it through ctx_execute instead.";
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
var PATH_RANGE_AGENT = "omp";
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
var DENY_WEBFETCH_JOIN = ", then ";
var POLICY_UNREADABLE_WARNING = "context-mode: your deny rules could not be read, so they are not applied. Fix: run ctx_doctor.";
var NEVER_DENY_HOSTS = Object.freeze(["claude.ai", "claude.site", "claudeusercontent.com"]);
var CURL_COMMANDS = Object.freeze(["curl", "wget"]);
var CURL_SILENT_FLAGS = Object.freeze({ curl: { short: "s", long: "--silent" }, wget: { short: "q", long: "--quiet" } });
var CURL_VERBOSE_FLAGS = Object.freeze(["-v", "--verbose", "--trace", "--trace-ascii"]);
var CURL_DUMP_HEADER_FLAG = "-D";
var BUILD_COMMANDS = Object.freeze(["gradlew", "gradle", "mvnw", "mvn", "sbt"]);
var FETCH_CALL = "fetch(";
var FETCH_QUOTES = "'\"`";
var HTTP_SCHEME = "http";
var INLINE_HTTP_CALLS = Object.freeze(["requests.get(", "requests.post(", "requests.put(", "http.get(", "http.request("]);
var SHELL_DUMP_COMMANDS = Object.freeze(["cat", "head", "tail", "sed", "less", "jq", "bat", "more"]);
var DUMP_COUNT_COMMANDS = Object.freeze(["head", "tail"]);
var DUMP_COUNT_FLAGS = Object.freeze(["-n", "-c", "--lines", "--bytes"]);
var DUMP_BYTE_FLAGS = Object.freeze(["-c", "--bytes"]);
var SED_COMMAND = "sed";
var SED_QUIET_FLAGS = Object.freeze(["-n", "--quiet", "--silent"]);
var JQ_COMMAND = "jq";
var READ_PATH_KEYS = Object.freeze(["file_path", "absolute_path", "path", "filePath"]);
var READ_PATH_LIST_KEY = "filePaths";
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
var READ_MEDIA_SNIFF_BYTES = 12;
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
var SHELL_TOOL = "Bash";
var EDIT_TOOLS = Object.freeze(["Write", "Edit"]);
var EDIT_PATH_KEYS = Object.freeze(["file_path", "path"]);
var BET_META_PREFIX = "bet:";
var LOSTBET_META_PREFIX = "lostbet:";
var RECALL_RANK_MARGIN_MS = 1500;
var RECALL_RANK_START_MS = HOOK_TIMEOUT_MS - 2 * RECALL_RANK_MARGIN_MS;
var SUBAGENT_SOURCE_PREFIX = "subagent:";
var RUN_WRAPPER_FILE = "run.mjs";
var RUN_WRAPPER_NODE = "node";
var RUN_WRAPPER_MIN_ARGS = 2;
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
var ECHO_MAX_BYTES = 256;
var LABEL_PREVIEW_BYTES = 32;
var REPORT_SOURCE_LABEL = "ctx_doctor:report";
var REPORT_POINTER = `ctx_search({queries:["FAIL","PASS","UNKNOWN"], source:${JSON.stringify(REPORT_SOURCE_LABEL)}})`;
var GIT_LS_REMOTE_TAG_ARGS = Object.freeze(["--tags", "--refs"]);
var RELEASE_TAG_PATTERN = "v*";
var D1_GIT_CHECK_FIX = `git ls-remote --tags --refs ${RELEASE_REPO_URL} "${RELEASE_TAG_PATTERN}"`;
var NPM_DEFAULT_REGISTRY = "https://registry.npmjs.org/";
var D1_DIST_TAGS_PATH = "-/package/context-mode/dist-tags";
var D1_REGISTRY_URL = NPM_DEFAULT_REGISTRY + D1_DIST_TAGS_PATH;
var NPM_GLOBAL_RC = Object.freeze(["etc", "npmrc"]);
var D2_NODE_FIX = `nvm install ${NODE_MIN.split(".")[0]}, or install it from https://nodejs.org; put it first on PATH, then restart the agent`;
var D3_PARTS = Object.freeze(["MCP entry", "hook entries", "hook timeout"]);
var PLUGIN_MARKETPLACE_NAME = "context-mode";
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
var GIT_NO_PROMPT_ENV = Object.freeze({ GIT_TERMINAL_PROMPT: "0" });
var GIT_NO_CRLF_ENV = Object.freeze({ GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.autocrlf", GIT_CONFIG_VALUE_0: "false" });
var GIT_BIN = "git";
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
var CODEX_FEATURES_HOOKS_KEY = Object.freeze(["features", "hooks"]);
var DB_SIBLING_SUFFIXES = Object.freeze(["", DB_WAL_SUFFIX, DB_SHM_SUFFIX]);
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
var V1_CODEX_HOOKS_DIR = Object.freeze(["hooks", "codex"]);
var V1_CODEX_SCRIPT_NAMES = Object.freeze([
  "pretooluse.mjs",
  "posttooluse.mjs",
  "sessionstart.mjs",
  "precompact.mjs",
  "userpromptsubmit.mjs",
  "stop.mjs"
]);
var V1_CACHE_HEAL_EXTS = Object.freeze([".mjs", ".sh"]);
var V1_PI_PACKAGE = "npm:context-mode";
var PI_NPM_UPDATE_ARGS = Object.freeze(["update", V1_PI_PACKAGE]);
var OMP_MARKET_ID = "context-mode@context-mode";
var OMP_MARKET_INSTALL = "omp plugin install " + OMP_MARKET_ID;
var OPENCODE_CACHE_HOME_SEGS = Object.freeze([".cache"]);
var CLAUDE_CONFIG_DIR_ENV = "CLAUDE_CONFIG_DIR";
var MANAGED_SETTINGS_DIRS = Object.freeze({
  darwin: "/Library/Application Support/ClaudeCode",
  win32: "C:\\Program Files\\ClaudeCode",
  linux: "/etc/claude-code"
});
var MANAGED_SETTINGS_FILE = "managed-settings.json";
var MANAGED_SETTINGS_DROPIN_DIR = "managed-settings.d";
var ASK_GRANTS_DIR = "ask-grants";
var ASK_GRANT_TTL_MS = 6e5;
var USER_ASK_REFUSED_SUFFIX = ": it runs only after your host asks you about this call. Run it again from a session where the context-mode hook runs, or remove the rule.";
var MAX_PARSED_RULES = 256;
var MAX_LINK_HOPS = 40;
var ANSI_HEX_DIGITS = Object.freeze({ x: 2, u: 4, U: 8 });
var ANSI_OCTAL_DIGITS = 3;
var ANSI_CTRL_MASK = 31;
var BYTE_MASK = 255;
var HEX_RADIX = 16;
var OCTAL_RADIX = 8;
var MAX_CODE_POINT = 1114111;
var MANAGED_SETTINGS_DIR_ENV = "CM_MANAGED_SETTINGS_DIR";
var CODEX_HOME_ENV = "CODEX_HOME";
var COPILOT_HOME_ENV = "COPILOT_HOME";
var COPILOT_MARKET_UPDATE = `copilot plugin marketplace update ${PLUGIN_MARKETPLACE_NAME} && copilot plugin update ${SERVER_KEY}@${PLUGIN_MARKETPLACE_NAME}`;
var GEMINI_CLI_HOME_ENV = "GEMINI_CLI_HOME";
var KIRO_HOME_ENV = "KIRO_HOME";
var OPENCODE_CONFIG_DIR_ENV = "OPENCODE_CONFIG_DIR";
var APPDATA_ENV = "APPDATA";
var VSCODE_USER_DIR_SEGMENTS = Object.freeze(["Code", "User"]);
var XDG_CONFIG_HOME_ENV = "XDG_CONFIG_HOME";
var VSCODE_MCP_FILE = "mcp.json";
var KIRO_AGENT_FILE = Object.freeze(["agents", "default.json"]);
var KIRO_STEERING_FILE = Object.freeze(["steering", "KIRO.md"]);
var PI_AGENT_DIR = "agent";
var OPENCODE_CONFIG_FILES = Object.freeze(["opencode.jsonc", "opencode.json"]);
var OPENCODE_NPM_SPEC_PREFIX = `${SERVER_KEY}@`;
var NPM_VERSION_SEP = "@";
var OPENCODE_NPM_LATEST = `${OPENCODE_NPM_SPEC_PREFIX}latest`;
var PI_NPM_LATEST = `${V1_PI_PACKAGE}${NPM_VERSION_SEP}latest`;
var V1_DATA_ROOT_ENTRIES = Object.freeze(["content", "platform.json"]);
var PI_ROLE = "custom";
var PI_AGENT_DIR_ENV = "PI_CODING_AGENT_DIR";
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
var OPENCODE_TOOL_PREFIX = SERVER_KEY + "_";
var OPENCODE_PLUGIN_PATH = Object.freeze(["opencode", "plugin.js"]);
var ZCODE_MCP_FEATURE_KEY = Object.freeze(["features", "mcp"]);
var CODEX_OMIT_TOOLS_FROM_FIELD = "omit_tools_from";
var CODEX_OMIT_DEFERRED = Object.freeze(["deferred"]);
var CODEX_APPROVAL_MODE_FIELD = "default_tools_approval_mode";
var CODEX_APPROVAL_APPROVE = "approve";
var HOST_MCP_REMOVE = Object.freeze({
  codex: Object.freeze(["codex", "mcp", "remove", SERVER_KEY])
});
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

// src/core/tools/run-wrapper.ts
import { randomUUID } from "node:crypto";
import { constants as osConstants } from "node:os";
import { dirname as dirname4, join as join9 } from "node:path";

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
    const r = resp;
    if (typeof r.stdout === "string" || typeof r.stderr === "string") {
      const out = typeof r.stdout === "string" ? r.stdout : "";
      const err = typeof r.stderr === "string" ? r.stderr : "";
      return err === "" ? out : out === "" ? err : out + "\n" + err;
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
function editConfirmation(r) {
  if (typeof r.filePath !== "string" || !("originalFile" in r) || !("structuredPatch" in r)) return null;
  if (r.type === "create") return "File created successfully at: " + r.filePath;
  return "The file " + r.filePath + " has been updated successfully.";
}
function textSlot(r) {
  const file = r.file;
  if (r.type === "text" && typeof file === "object" && file !== null && typeof file.content === "string") {
    return { text: file.content, put: (o, output) => ({ ...o, file: readFile(o.file, output) }) };
  }
  if (isGrepContent(r)) return { text: r.content, put: (o, output) => ({ ...o, content: output }) };
  if (Array.isArray(r.filenames) && r.filenames.every((f) => typeof f === "string")) {
    return { text: r.filenames.join("\n"), put: (o, output) => ({ ...o, filenames: output.split("\n") }) };
  }
  if (typeof r.result === "string") return { text: r.result, put: (o, output) => ({ ...o, result: output }) };
  return null;
}
function readFile(file, output) {
  const start = typeof file.startLine === "number" ? file.startLine : 1;
  const lines = String(file.content).split("\n");
  const read2 = typeof file.numLines === "number" ? file.numLines : lines.length;
  const out = output.split("\n");
  const run = firstRun(lines, out);
  if (run === null) return { ...file, content: output, startLine: start + read2, numLines: out.length };
  const kept = out.slice(0, run.length);
  if (run.length < out.length) kept.push(out[out.length - 1]);
  return { ...file, content: kept.join("\n"), startLine: start + run.at, numLines: kept.length };
}
function firstRun(lines, out) {
  let best = null;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] !== out[0]) continue;
    let n = 1;
    while (n < out.length && i + n < lines.length && lines[i + n] === out[n]) n++;
    if (best === null || n > best.length) best = { at: i, length: n };
    if (n === out.length) break;
  }
  return best;
}
function isShellShape(resp) {
  const r = resp;
  return typeof r.stdout === "string" || typeof r.stderr === "string";
}
function isGrepContent(resp) {
  const r = resp;
  return (r.mode === "content" || r.mode === "count") && typeof r.content === "string";
}
function blocksOf(resp) {
  const parts2 = [];
  let keep = false;
  for (const b of resp) {
    const blk = typeof b === "object" && b !== null ? b : {};
    if (blk.type === "text" && typeof blk.text === "string") parts2.push(blk.text);
    else keep = true;
  }
  return { text: parts2.join("\n"), keep };
}
function readResult(resp) {
  const text = outputOf(resp);
  const isError = typeof resp === "object" && resp !== null && resp.is_error === true;
  const info = { isError, bytes: Buffer.byteLength(text), text };
  if (typeof resp === "object" && resp !== null && !Array.isArray(resp)) {
    const confirm = editConfirmation(resp);
    if (confirm !== null) info.bytes = Buffer.byteLength(confirm);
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
    const r = resp;
    if (typeof r.persistedOutputPath === "string" && r.persistedOutputPath !== "" && typeof r.persistedOutputSize === "number" && r.persistedOutputSize > info.bytes) {
      info.persistedPath = r.persistedOutputPath;
    }
  }
  return info;
}
function decodeClaudeShape(raw, agent, ownPrefix, sources) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(agent + ": hook payload is not a JSON object");
  const p = raw;
  const event = CLAUDE_SHAPE_EVENTS.find((e) => e === p.hook_event_name);
  if (event === void 0) throw new Error(agent + ": unknown hook event " + String(p.hook_event_name));
  const ev = { event, agent, sessionId: String(p.session_id ?? ""), cwd: String(p.cwd ?? "") };
  if (typeof p.agent_id === "string") {
    ev.agentId = p.agent_id;
    if (typeof p.agent_type === "string") ev.agentType = p.agent_type;
  }
  if (event === "SessionStart" && typeof p.source === "string" && sources[p.source] !== void 0) ev.source = sources[p.source];
  if (event === "UserPromptSubmit" && typeof p.prompt === "string") ev.prompt = p.prompt;
  if (event === "PreToolUse" || event === "PostToolUse") {
    const name = String(p.tool_name ?? "");
    const input = typeof p.tool_input === "object" && p.tool_input !== null ? p.tool_input : {};
    const tool = { name, canonicalName: canonicalName(name, ownPrefix), input };
    if (typeof p.tool_use_id === "string" && p.tool_use_id !== "") tool.callId = p.tool_use_id;
    ev.tool = tool;
  }
  if (event === "PostToolUse") ev.result = readResult(p.tool_response);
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
function encodeClaudeShape(ev, d, hasReplace2) {
  const out = (fields) => ({
    stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: ev.event, ...fields } }),
    exitCode: 0
  });
  switch (d.kind) {
    case "allow":
      return { stdout: "", exitCode: 0 };
    case "hint":
      return out({ additionalContext: d.text });
    case "deny":
      return out({ permissionDecision: "deny", permissionDecisionReason: d.rewritten === void 0 ? d.reason : d.rewritten + "\n" + d.reason });
    case "ask":
      return out({ permissionDecision: "ask", permissionDecisionReason: d.reason });
    case "replace":
      return hasReplace2 && ev.event === "PostToolUse" ? out({ updatedToolOutput: replaceShape(ev, d.output) }) : { stdout: "", exitCode: 0 };
  }
}
var REQUIRED_FIELDS = {
  PreToolUse: ["tool_name"],
  PostToolUse: ["tool_name", "tool_response"]
};
function fnv1a(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
function requireFields(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return;
  const p = raw;
  if (p.hook_event_name === void 0) throw new Error("claude-code: missing required field hook_event_name");
  for (const f of REQUIRED_FIELDS[p.hook_event_name] ?? []) {
    if (p[f] === void 0) throw new Error("claude-code: missing required field " + f);
  }
}
function decode(raw) {
  requireFields(raw);
  const failure = typeof raw === "object" && raw !== null && !Array.isArray(raw) && raw.hook_event_name === FAILURE_EVENT;
  const payload = failure ? { ...raw, hook_event_name: "PostToolUse" } : raw;
  const ev = decodeClaudeShape(payload, "claude-code", TOOL_NAME_PREFIX, CLAUDE_SOURCES);
  if (failure) {
    const error = raw.error;
    const text = typeof error === "string" ? error : error === void 0 ? "" : JSON.stringify(error);
    ev.result = { isError: true, bytes: Buffer.byteLength(text), text, keep: true };
  }
  if (ev.tool !== void 0 && ev.tool.name === POWERSHELL_TOOL) ev.tool.canonicalName = SHELL_CANONICAL;
  if (ev.cwd === "") ev.cwd = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  if (ev.event === "PostToolUse" && ev.tool !== void 0 && ev.tool.callId === void 0) {
    const cmd = typeof ev.tool.input.command === "string" ? ev.tool.input.command : JSON.stringify(ev.tool.input);
    ev.tool.callId = "h" + fnv1a(ev.tool.name + "\0" + cmd + "\0" + String(ev.turn ?? 0));
  }
  return ev;
}
function encode(ev, d, _extra) {
  return encodeClaudeShape(ev, d, true);
}

// src/adapters/codex.ts
var TOOL_NAME_PREFIX2 = "mcp__context_mode__";
var CODEX_SOURCES = { startup: "startup", resume: "resume", clear: "clear", compact: "compact", fork: "resume" };
var STOP_EVENT = "Stop";
var EMPTY = { stdout: "", exitCode: 0 };
function decode2(raw) {
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw) && raw.hook_event_name === STOP_EVENT) {
    const p = raw;
    return { event: STOP_EVENT, agent: "codex", sessionId: String(p.session_id ?? ""), cwd: String(p.cwd ?? "") };
  }
  return decodeClaudeShape(raw, "codex", TOOL_NAME_PREFIX2, CODEX_SOURCES);
}
function encode2(ev, d, _extra) {
  if (ev.event === STOP_EVENT) return EMPTY;
  return encodeClaudeShape(ev, d, false);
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
function own(p, key) {
  return Object.hasOwn(p, key) ? p[key] : void 0;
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
  const m = mcp;
  const server = own(m, "server_name");
  const tool = own(m, "tool_name");
  if (typeof server !== "string" || typeof tool !== "string") return name;
  return "mcp:" + server + ":" + tool;
}
function partsText(llm) {
  if (!Array.isArray(llm) || llm.length === 0) return void 0;
  const out = [];
  for (const part of llm) {
    if (typeof part === "string") {
      out.push(part);
      continue;
    }
    if (typeof part !== "object" || part === null) return void 0;
    const t = own(part, "text");
    if (typeof t !== "string") return void 0;
    out.push(t);
  }
  return out.join("");
}
function readResult2(resp) {
  const obj = typeof resp === "object" && resp !== null ? resp : void 0;
  const llm = obj === void 0 ? void 0 : own(obj, "llmContent");
  const text = resp === void 0 ? "" : typeof resp === "string" ? resp : typeof llm === "string" ? llm : partsText(llm) ?? JSON.stringify(resp);
  const err = obj === void 0 ? void 0 : own(obj, "error");
  const info = { isError: err !== void 0 && err !== null, bytes: Buffer.byteLength(text), text };
  if (hasMediaPart(llm)) info.keep = true;
  return info;
}
function hasMediaPart(llm) {
  const parts2 = Array.isArray(llm) ? llm : [llm];
  return parts2.some((p) => typeof p === "object" && p !== null && (Object.hasOwn(p, "inlineData") || Object.hasOwn(p, "fileData")));
}
var URL_STARTS = ["https://", "http://"];
var URL_TRAIL = `.,;:!?)]}>'"`;
var SPACE = " 	\n\r\f\v";
function words(text) {
  const out = [];
  let cur = "";
  for (const ch of text) {
    if (SPACE.includes(ch)) {
      if (cur !== "") out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur !== "") out.push(cur);
  return out;
}
function firstUrl(prompt) {
  if (typeof prompt !== "string") return void 0;
  for (const word of words(prompt)) {
    const lower = word.toLowerCase();
    const at2 = URL_STARTS.map((s) => lower.indexOf(s)).filter((i) => i >= 0).sort((a, b) => a - b)[0];
    if (at2 === void 0) continue;
    let url = word.slice(at2);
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
    const list2 = Array.isArray(inc) ? inc.filter((v) => typeof v === "string") : [];
    return list2.length === 0 ? input : { ...input, file_path: list2.join(" ") };
  }
  return input;
}
function decode3(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("gemini: hook payload is not a JSON object");
  const p = raw;
  const native = own(p, "hook_event_name");
  const event = typeof native === "string" && Object.hasOwn(GEMINI_EVENTS, native) ? GEMINI_EVENTS[native] : void 0;
  if (event === void 0) throw new Error("gemini: unknown hook event " + String(native));
  const ev = { event, agent: "gemini", sessionId: String(own(p, "session_id") ?? ""), cwd: String(own(p, "cwd") ?? "") };
  const source = own(p, "source");
  if (event === "SessionStart" && typeof source === "string" && Object.hasOwn(GEMINI_SOURCES, source)) ev.source = GEMINI_SOURCES[source];
  const prompt = own(p, "prompt");
  if (event === "UserPromptSubmit" && typeof prompt === "string") ev.prompt = prompt;
  if (event === "PreToolUse" || event === "PostToolUse") {
    const name = String(own(p, "tool_name") ?? "");
    const input = own(p, "tool_input");
    ev.tool = {
      name,
      canonicalName: canonicalName2(name, own(p, "mcp_context")),
      input: nativeInput(name, typeof input === "object" && input !== null && !Array.isArray(input) ? input : {})
    };
  }
  if (event === "PostToolUse") ev.result = readResult2(own(p, "tool_response"));
  return ev;
}
function encode3(ev, d, _extra) {
  switch (d.kind) {
    case "ask":
    // D-1465-CC-ASK-1: ask rules come from Claude Code settings only; this host runs the call
    case "allow":
      return EMPTY2;
    case "hint":
      if (!HINT_EVENTS.includes(ev.event)) return EMPTY2;
      return { stdout: JSON.stringify({ hookSpecificOutput: { additionalContext: d.text } }), exitCode: 0 };
    case "deny":
      if (!DENY_EVENTS.includes(ev.event)) return EMPTY2;
      return { stdout: JSON.stringify({ decision: "deny", reason: d.rewritten === void 0 ? d.reason : d.rewritten + "\n" + d.reason }), exitCode: 0 };
    case "replace":
      if (ev.event !== "PostToolUse") return EMPTY2;
      return { stdout: JSON.stringify({ decision: "deny", reason: GEMINI_REPLACE_LEAD + d.output }), exitCode: 0 };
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
    const text = typeof error === "string" ? error : error === void 0 ? "" : JSON.stringify(error);
    ev.result = { isError: true, bytes: Buffer.byteLength(text), text };
  }
  return ev;
}
function encode4(ev, d, _extra) {
  return encodeClaudeShape(ev, d, false);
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
var NATIVE_TO_CANONICAL3 = Object.fromEntries(SHELL_TOOL_NAMES2.map((n) => [n, "Bash"]));
function canonicalName3(name) {
  if (name.startsWith(TOOL_NAME_PREFIX5)) return name.slice(TOOL_NAME_PREFIX5.length);
  if (Object.hasOwn(NATIVE_TO_CANONICAL3, name)) return NATIVE_TO_CANONICAL3[name];
  return name;
}
var isNum = (v) => typeof v === "number" && Number.isFinite(v);
function viewRange(name, input) {
  const r = input.view_range;
  if (name !== "view" || !Array.isArray(r) || !isNum(r[0])) return input;
  const out = { ...input, offset: r[0] };
  if (isNum(r[1]) && r[1] >= r[0]) out.limit = r[1] - r[0] + 1;
  return out;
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
  const r = isRecord(v) ? v : {};
  const text = typeof r[k.text] === "string" ? r[k.text] : failure && typeof error === "string" ? error : "";
  const isError = failure || typeof r[k.type] === "string" && r[k.type] !== RESULT_SUCCESS;
  return { isError, bytes: Buffer.byteLength(text), text };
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
    const toolName2 = String(raw[k.tool] ?? "");
    const tool = { name: toolName2, canonicalName: canonicalName3(toolName2), input: viewRange(toolName2, readArgs(raw[k.args])) };
    ev.tool = tool;
  }
  if (event === "PostToolUse") ev.result = readResult3(raw[k.result], native.casing, native.failure, raw.error);
  return ev;
}
var EMPTY3 = { stdout: "", exitCode: 0 };
function encode5(ev, d, _extra) {
  switch (d.kind) {
    case "ask":
    // D-1465-CC-ASK-1: ask rules come from Claude Code settings only; this host runs the call
    case "allow":
      return EMPTY3;
    case "hint":
      return ev.event === "PostToolUse" ? EMPTY3 : { stdout: JSON.stringify({ additionalContext: d.text }), exitCode: 0 };
    case "deny":
      if (ev.event !== "PreToolUse") return EMPTY3;
      return {
        stdout: JSON.stringify({ permissionDecision: "deny", permissionDecisionReason: d.rewritten === void 0 ? d.reason : d.rewritten + "\n" + d.reason }),
        exitCode: 0
      };
    case "replace":
      if (ev.event !== "PostToolUse") return EMPTY3;
      return { stdout: JSON.stringify({ modifiedResult: { resultType: RESULT_SUCCESS, textResultForLlm: d.output } }), exitCode: 0 };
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
  ...SHELL_TOOL_NAMES3.map((n) => [n, "Bash"]),
  ...READ_TOOL_NAMES.map((n) => [n, "Read"]),
  ...WEBFETCH_TOOL_NAMES.map((n) => [n, "WebFetch"])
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
    const out = { ...input };
    if (name === "read_file") {
      if (typeof input.filePath === "string") out.file_path = input.filePath;
      if (isNum2(input.startLine)) out.offset = input.startLine;
      if (isNum2(input.startLine) && isNum2(input.endLine) && input.endLine >= input.startLine) out.limit = input.endLine - input.startLine + 1;
    } else if (Array.isArray(input.view_range) && isNum2(input.view_range[0])) {
      out.offset = input.view_range[0];
      const end = input.view_range[1];
      if (isNum2(end) && end >= input.view_range[0]) out.limit = end - input.view_range[0] + 1;
    }
    return out;
  }
  if (canonical === "WebFetch" && name === "fetch_webpage" && Array.isArray(input.urls) && typeof input.urls[0] === "string") {
    return { ...input, url: input.urls[0] };
  }
  return input;
}
function readResult4(resp) {
  const text = resp === void 0 ? "" : typeof resp === "string" ? resp : JSON.stringify(resp);
  const isError = typeof resp === "object" && resp !== null && resp.is_error === true;
  return { isError, bytes: Buffer.byteLength(text), text };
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
  const r = isRecord2(v) ? v : {};
  const text = typeof r.textResultForLlm === "string" ? r.textResultForLlm : failure && typeof error === "string" ? error : "";
  return { isError: failure || typeof r.resultType === "string" && r.resultType !== RESULT_SUCCESS2, bytes: Buffer.byteLength(text), text };
}
function decodeCamel(p, name) {
  const event = typeof name === "string" ? CAMEL_EVENTS[name] ?? VSCODE_EVENTS.find((e) => e === name) : void 0;
  if (event === void 0) throw new Error("vscode: unknown hook event " + String(name));
  const ev = { event, agent: "vscode", sessionId: String(p.sessionId ?? ""), cwd: String(p.cwd ?? "") };
  if (event === "SessionStart" && typeof p.source === "string" && SESSION_SOURCES[p.source] !== void 0) ev.source = SESSION_SOURCES[p.source];
  if (event === "UserPromptSubmit" && typeof p.prompt === "string") ev.prompt = p.prompt;
  if (event === "PreToolUse" || event === "PostToolUse") {
    const toolName2 = String(p.toolName ?? "");
    const canonical = canonicalName4(toolName2);
    ev.tool = { name: toolName2, canonicalName: canonical, input: policyInput(toolName2, canonical, readArgs2(p.toolArgs)) };
  }
  if (event === "PostToolUse") ev.result = readCamelResult(p.toolResult, name === CAMEL_FAILURE, p.error);
  return ev;
}
function decode6(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("vscode: hook payload is not a JSON object");
  const p = raw;
  if (p.hookEventName !== void 0) return decodeCamel(p, p.hookEventName);
  if (p.hook_event_name === void 0) {
    const byKey = EVENT_BY_KEY2.find(([keys]) => keys.every((key) => Object.hasOwn(p, key)))?.[1];
    if (byKey === void 0) throw new Error("vscode: missing required field hook_event_name");
    return decodeCamel(p, byKey);
  }
  const event = VSCODE_EVENTS.find((e) => e === p.hook_event_name);
  if (event === void 0) throw new Error("vscode: unknown hook event " + String(p.hook_event_name));
  const ev = { event, agent: "vscode", sessionId: String(p.session_id ?? ""), cwd: String(p.cwd ?? "") };
  if (event === "SessionStart" && p.source === SESSION_START_NEW) ev.source = "startup";
  if (event === "UserPromptSubmit" && typeof p.prompt === "string") ev.prompt = p.prompt;
  if (event === "PreToolUse" || event === "PostToolUse") {
    const name = String(p.tool_name ?? "");
    const input = isRecord2(p.tool_input) ? p.tool_input : {};
    const canonical = canonicalName4(name);
    ev.tool = { name, canonicalName: canonical, input: policyInput(name, canonical, input) };
  }
  if (event === "PostToolUse") ev.result = readResult4(p.tool_response);
  return ev;
}
function encode6(ev, d, _extra) {
  return encodeClaudeShape(ev, d, false);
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
var NATIVE_TO_CANONICAL5 = Object.fromEntries(SHELL_TOOL_NAMES4.map((n) => [n, "Bash"]));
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
  const text = resp === void 0 ? "" : typeof resp === "string" ? resp : JSON.stringify(resp);
  return { isError: false, bytes: Buffer.byteLength(text), text };
}
function decode7(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("kiro: hook payload is not a JSON object");
  const p = raw;
  const native = typeof p.hook_event_name === "string" ? p.hook_event_name : "";
  const event = Object.prototype.hasOwnProperty.call(KIRO_EVENTS, native) ? KIRO_EVENTS[native] : void 0;
  if (event === void 0) throw new Error("kiro: unknown hook event " + String(p.hook_event_name));
  const ev = { event, agent: "kiro", sessionId: String(p.session_id ?? ""), cwd: String(p.cwd ?? "") };
  if (event === "SessionStart" && typeof p.source === "string" && KIRO_SOURCES[p.source] !== void 0) ev.source = KIRO_SOURCES[p.source];
  if (event === "UserPromptSubmit") {
    const field = p[PROMPT_FIELD];
    const prompt = typeof field === "string" ? field : process.env[PROMPT_ENV];
    if (prompt !== void 0) ev.prompt = prompt;
  }
  if (event === "PreToolUse" || event === "PostToolUse") {
    const name = String(p.tool_name ?? "");
    const input = typeof p.tool_input === "object" && p.tool_input !== null && !Array.isArray(p.tool_input) ? p.tool_input : {};
    ev.tool = { name, canonicalName: canonicalName5(name), input };
  }
  if (event === "PostToolUse") ev.result = readResult5(p.tool_response);
  return ev;
}
function encode7(ev, d, _extra) {
  if (ev.event === "UserPromptSubmit") return { stdout: d.kind === "hint" ? d.text : "", exitCode: 0 };
  switch (d.kind) {
    case "ask":
    // D-1465-CC-ASK-1: ask rules come from Claude Code settings only; this host runs the call
    case "allow":
      return { stdout: "", exitCode: 0 };
    case "hint":
      return { stdout: d.text, exitCode: 0 };
    case "deny":
      return { stdout: "", stderr: d.rewritten === void 0 ? d.reason : d.rewritten + "\n" + d.reason, exitCode: 2 };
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
  const p = { ...raw };
  for (const [snake, camel] of Object.entries(TWINS)) if (p[snake] === void 0) p[snake] = p[camel];
  const failure = p.hook_event_name === FAILURE_EVENT3;
  if (failure) p.hook_event_name = "PostToolUse";
  const toolName2 = typeof p.tool_name === "string" ? p.tool_name : "";
  const prefix = toolName2.startsWith(PLUGIN_TOOL_NAME_PREFIX) ? PLUGIN_TOOL_NAME_PREFIX : TOOL_NAME_PREFIX8;
  const ev = decodeClaudeShape(p, "zcode", prefix, ZCODE_SOURCES);
  if (failure) {
    const text = typeof p.error === "string" ? p.error : p.error === void 0 ? "" : JSON.stringify(p.error);
    ev.result = { isError: true, bytes: Buffer.byteLength(text), text };
  }
  return ev;
}
function encode8(ev, d, _extra) {
  return encodeClaudeShape(ev, d, false);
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
function readResult6(p) {
  const text = p.content === void 0 ? "" : typeof p.content === "string" ? p.content : JSON.stringify(p.content);
  const info = { isError: p.isError === true, bytes: Buffer.byteLength(text), text };
  if (typeof p.exitCode === "number") info.exitCode = p.exitCode;
  if (p.keep === true) info.keep = true;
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
  const d = record(details);
  const job = record(d.async);
  if (job.state === "running" && typeof job.jobId === "string" && job.jobId !== "") {
    return { line: JOB_RUNNING_LINE(job.jobId), seen: ["ackgrounded as " + job.jobId, "ackgrounded as job " + job.jobId] };
  }
  return d.outputIncomplete === true ? { line: OUTPUT_INCOMPLETE_LINE, seen: [OUTPUT_INCOMPLETE_LINE] } : void 0;
}
function decode9(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("pi: hook payload is not an object");
  const p = raw;
  const native = typeof p.type === "string" ? p.type : "";
  const row = Object.prototype.hasOwnProperty.call(PI_EVENTS, native) ? PI_EVENTS[native] : void 0;
  if (row === void 0) throw new Error("pi: unknown hook event " + String(p.type));
  const ev = { event: row.event, agent: "pi", sessionId: String(p.sessionId ?? ""), cwd: String(p.cwd ?? "") };
  if (row.source !== void 0) ev.source = row.source;
  if (row.event === "UserPromptSubmit" && typeof p.message === "string") ev.prompt = p.message;
  if (row.event === "PreToolUse" || row.event === "PostToolUse") {
    const name = String(p.toolName ?? "");
    ev.tool = { name, canonicalName: Object.hasOwn(NATIVE_TO_CANONICAL6, name) ? NATIVE_TO_CANONICAL6[name] : name, input: record(p.input) };
    if (typeof p.toolCallId === "string") ev.tool.callId = p.toolCallId;
    if (typeof p.parentToolCallId === "string" && p.parentToolCallId !== "") ev.tool.parentCallId = p.parentToolCallId;
  }
  if (row.event === "PostToolUse") ev.result = readResult6(p);
  if (p.ctxTools === false) ev.ctxTools = false;
  if (typeof p.turn === "number") ev.turn = p.turn;
  return ev;
}
function stdoutFor(ev, d) {
  switch (d?.kind) {
    case "hint":
      return { stdout: ev.event === "SessionStart" ? d.text : "", exitCode: 0 };
    case "deny":
      if (ev.event !== "PreToolUse") return { stdout: "", exitCode: 0 };
      return { stdout: d.rewritten === void 0 ? d.reason : d.rewritten + "\n" + d.reason, exitCode: 2 };
    case "replace":
      return { stdout: ev.event === "PostToolUse" ? d.output : "", exitCode: 0 };
  }
  return { stdout: "", exitCode: 0 };
}
function encode9(ev, d, _extra) {
  const out = stdoutFor(ev, d);
  if (d?.kind === "allow" || d?.kind === "ask") return out;
  return { stdout: out.stdout, exitCode: out.exitCode, role: PI_ROLE, content: out.stdout, timestamp: Date.now() };
}
function checkPermission(out) {
  return out.exitCode === 2 ? { block: true, reason: out.stdout } : void 0;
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
var NATIVE_TO_CANONICAL7 = { webfetch: "WebFetch", [READ_TOOL_NAME]: "Read", [SKILL_TOOL_NAME]: "Skill", ...Object.fromEntries(SHELL_TOOL_NAMES5.map((n) => [n, "Bash"])) };
function toCanonicalTool(name) {
  if (name.startsWith(OWN_WIRE_PREFIX)) return name.slice(OWN_WIRE_PREFIX.length);
  return Object.prototype.hasOwnProperty.call(NATIVE_TO_CANONICAL7, name) ? NATIVE_TO_CANONICAL7[name] : name;
}
function record2(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? v : {};
}
function readResult7(p) {
  const text = p.output === void 0 ? "" : typeof p.output === "string" ? p.output : JSON.stringify(p.output);
  const info = { isError: p.isError === true, bytes: Buffer.byteLength(text), text };
  if (typeof p.exitCode === "number") info.exitCode = p.exitCode;
  return info;
}
function decode10(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("opencode: hook payload is not an object");
  const p = raw;
  const native = typeof p.type === "string" ? p.type : "";
  const event = Object.prototype.hasOwnProperty.call(OPENCODE_EVENTS, native) ? OPENCODE_EVENTS[native] : void 0;
  if (event === void 0) throw new Error("opencode: unknown hook event " + String(p.type));
  const ev = { event, agent: "opencode", sessionId: String(p.sessionID ?? ""), cwd: String(p.directory ?? "") };
  if (typeof p.agentID === "string" && p.agentID !== "") {
    ev.agentId = p.agentID;
    ev.agentType = p.agentID;
  }
  if (Array.isArray(p.agentTools)) ev.agentTools = p.agentTools.filter((t) => typeof t === "string");
  if (event === "UserPromptSubmit" && typeof p.message === "string") ev.prompt = p.message;
  if (event === "PreToolUse" || event === "PostToolUse") {
    const name = String(p.tool ?? "");
    ev.tool = { name, canonicalName: toCanonicalTool(name), input: record2(p.args) };
    if (typeof p.callID === "string") ev.tool.callId = p.callID;
  }
  if (event === "PostToolUse") ev.result = readResult7(p);
  if (typeof p.turn === "number") ev.turn = p.turn;
  return ev;
}
function encode10(ev, d, _extra) {
  switch (d.kind) {
    case "ask":
    // D-1465-CC-ASK-1: ask rules come from Claude Code settings only; this host runs the call
    case "allow":
      return { stdout: "", exitCode: 0 };
    case "hint":
      return { stdout: ev.event === "SessionStart" ? d.text : "", exitCode: 0 };
    case "deny":
      if (ev.event !== "PreToolUse") return { stdout: "", exitCode: 0 };
      return { stdout: d.rewritten === void 0 ? d.reason : d.rewritten + "\n" + d.reason, exitCode: 2 };
    case "replace":
      return { stdout: ev.event === "PostToolUse" ? d.output : "", exitCode: 0 };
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
var BY_ID = new Map(ADAPTERS.map((r) => [r.id, r]));
var REPLACE_ROWS = /* @__PURE__ */ new Set(["claude-code", "gemini", "copilot-cli", "pi", "opencode", "omp"]);
function hasReplace(row) {
  return REPLACE_ROWS.has(row.id);
}
var DUMP_REPLACE_ROWS = /* @__PURE__ */ new Set(["claude-code", "copilot-cli", "pi", "omp"]);
function dumpRunsThenReplaces(row) {
  return DUMP_REPLACE_ROWS.has(row.id) && hasReplace(row);
}
function getAdapter(id) {
  return BY_ID.get(id);
}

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
  let out = "";
  let i = 0;
  while (i < template.length) {
    if (template[i] !== "<") {
      out += template[i];
      i += 1;
      continue;
    }
    let j = i + 1;
    while (j < template.length && template[j] !== "<" && template[j] !== ">") j += 1;
    if (j >= template.length) {
      out += template.slice(i);
      break;
    }
    if (template[j] === "<") {
      out += "<";
      i += 1;
      continue;
    }
    const name = template.slice(i + 1, j);
    const value = vars[name];
    if (value === void 0) throw new Error("formatError: missing var " + name + " for " + code);
    out += String(value);
    i = j + 1;
  }
  return out;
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

// src/core/store/schema.ts
var SCHEMA_VERSION2 = SCHEMA_VERSION;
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
var DDL_V2 = `
CREATE UNIQUE INDEX IF NOT EXISTS idx_events_cost_session_turn ON events(session_id, turn) WHERE kind = 'cost';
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
var DDL_V4 = `
CREATE VIRTUAL TABLE chunks_tri USING fts5(
  body,
  title,
  tokenize = 'trigram',
  content = ''
);
INSERT INTO chunks_tri(rowid, body, title) SELECT rowid, body, title FROM chunks;
CREATE VIRTUAL TABLE chunks_vocab USING fts5vocab(chunks, 'row');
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
var DDL_V6 = `
UPDATE sources SET label = replace(label, char(92), '/') WHERE kind = 'path' AND instr(label, char(92)) > 0;
`;
var DDL_V7 = `
ALTER TABLE sources ADD COLUMN unit_lo INTEGER;
ALTER TABLE sources ADD COLUMN unit_hi INTEGER;
CREATE INDEX IF NOT EXISTS idx_sources_session ON sources(session_id, id);
UPDATE sources SET unit_lo = g.lo, unit_hi = g.hi
  FROM (SELECT source_id, MIN(rowid) AS lo, MAX(rowid) AS hi FROM line_units GROUP BY source_id) AS g
  WHERE g.source_id = sources.id;
`;
var DDL_V8 = `
ALTER TABLE events ADD COLUMN subagent TEXT;
`;
var DDL_V9 = `
ALTER TABLE events ADD COLUMN call_id TEXT;
CREATE INDEX IF NOT EXISTS idx_events_call_id ON events(call_id) WHERE call_id IS NOT NULL;
`;
var DDL_V10 = `
CREATE INDEX IF NOT EXISTS idx_events_session_seq_state ON events(session_id, seq, kind, ok, path, turn);
`;
var DDL_V11 = `
CREATE INDEX IF NOT EXISTS idx_events_worktree_seq ON events(worktree, seq, session_id, kind);
`;
var DDL_V12 = `
ALTER TABLE sources ADD COLUMN chunk_lo INTEGER;
ALTER TABLE sources ADD COLUMN chunk_hi INTEGER;
UPDATE sources SET chunk_lo = g.lo, chunk_hi = g.hi
  FROM (SELECT source_id, MIN(rowid) AS lo, MAX(rowid) AS hi FROM chunks GROUP BY source_id) AS g
  WHERE g.source_id = sources.id;
`;
var MIGRATIONS = [
  { version: 1, sql: DDL },
  { version: 2, sql: DDL_V2 },
  { version: 3, sql: DDL_V3, rebuildsRows: true },
  { version: 4, sql: DDL_V4, rebuildsRows: true },
  { version: 5, sql: DDL_V5 },
  { version: 6, sql: DDL_V6 },
  { version: 7, sql: DDL_V7 },
  { version: 8, sql: DDL_V8 },
  { version: 9, sql: DDL_V9 },
  { version: 10, sql: DDL_V10, indexesRows: true },
  { version: 11, sql: DDL_V11, indexesRows: true },
  { version: 12, sql: DDL_V12, indexesRows: true }
];
function targetVersion(fromVersion, inCall) {
  if (!inCall) return SCHEMA_VERSION2;
  let to = fromVersion;
  for (const step of MIGRATIONS) {
    if (step.version <= fromVersion) continue;
    if (step.indexesRows === true || step.rebuildsRows === true) break;
    to = step.version;
  }
  return to;
}
function readable(version) {
  return version <= SCHEMA_VERSION2 && MIGRATIONS.every((step) => step.version <= version || step.indexesRows === true);
}
function applyMigrations(db, fromVersion, opts) {
  if (fromVersion === SCHEMA_VERSION2) return;
  if (fromVersion > SCHEMA_VERSION2) {
    throw new CtxError("SCHEMA_STALE", { found: fromVersion, want: SCHEMA_VERSION2 });
  }
  const inCall = opts?.inCall === true;
  if (targetVersion(fromVersion, inCall) === fromVersion) return;
  db.exec(PRAGMAS);
  db.exec("BEGIN IMMEDIATE");
  try {
    const at2 = opts?.privateFile === true ? fromVersion : Number(db.prepare("PRAGMA user_version").get().user_version);
    if (at2 > SCHEMA_VERSION2) throw new CtxError("SCHEMA_STALE", { found: at2, want: SCHEMA_VERSION2 });
    const to = targetVersion(at2, inCall);
    for (const step of MIGRATIONS) {
      if (step.version > at2 && step.version <= to) db.exec(step.sql);
    }
    if (to !== at2) db.exec(`PRAGMA user_version = ${to}`);
    db.exec("COMMIT");
  } catch (err) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw err;
  }
}

// src/core/store/open-read.ts
function openReadOnlyHandle(sqlite, path4, opts = {}) {
  const bun = "bun" in opts ? opts.bun : process.versions.bun;
  if (bun === void 0) return new sqlite.DatabaseSync(path4, { timeout: DB_TIMEOUT_MS, readOnly: true });
  const raw = new sqlite.DatabaseSync(path4, { timeout: DB_TIMEOUT_MS });
  if (opts.queryOnly !== false) raw.exec("PRAGMA query_only = ON");
  return raw;
}

// src/core/store/deferred.ts
var pending = /* @__PURE__ */ new Map();
var running = /* @__PURE__ */ new Map();
function markPending(path4, version) {
  pending.set(path4, version);
}
function settled(path4) {
  return running.get(path4);
}

// src/core/store/db.ts
var { existsSync, linkSync, mkdirSync, renameSync, rmSync, statSync } = process.getBuiltinModule("node:fs");
function versionParts(v) {
  const bare = v.startsWith("v") ? v.slice(1) : v;
  return bare.split(".").map((p) => Number.parseInt(p, 10));
}
function isBelow(found, min) {
  const a = versionParts(found);
  const b = versionParts(min);
  for (let i = 0; i < b.length; i += 1) {
    const x = a[i] ?? 0;
    if (x !== b[i]) return x < b[i];
  }
  return false;
}
function isCorrupt(err) {
  if (typeof err !== "object" || err === null) return false;
  const code = err.errcode;
  if (typeof code !== "number") return false;
  const primary = code & SQLITE_PRIMARY_CODE_MASK;
  return primary === SQLITE_CORRUPT_CODE || primary === SQLITE_NOTADB_CODE;
}
async function loadSqlite() {
  try {
    return await import("node:sqlite");
  } catch {
    throw new CtxError("NO_SQLITE");
  }
}
function readUserVersion(raw) {
  const row = raw.prepare("PRAGMA user_version").get();
  return row.user_version;
}
function errCode(err) {
  return err.code ?? "";
}
function publishWithoutLink(tmp, path4) {
  const claim = path4 + DB_PUBLISH_CLAIM_SUFFIX;
  const start = Date.now();
  for (; ; ) {
    if (existsSync(path4)) return;
    try {
      mkdirSync(claim);
    } catch (err) {
      if (!DB_CLAIM_BUSY_CODES.includes(errCode(err))) throw err;
      if (Date.now() - start < DB_TIMEOUT_MS) {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, DB_PUBLISH_POLL_MS);
        continue;
      }
      const held = statSync(claim, { throwIfNoEntry: false });
      if (held !== void 0 && held.mtimeMs < start) rmSync(claim, { recursive: true, force: true });
      throw new Error(`context.db was not published within ${DB_TIMEOUT_MS} ms: ${claim} was held; open again`);
    }
    try {
      if (!existsSync(path4)) renameSync(tmp, path4);
    } finally {
      rmSync(claim, { recursive: true, force: true });
    }
    return;
  }
}
function createAtomically(sqlite, path4) {
  const { randomUUID: randomUUID2 } = process.getBuiltinModule("node:crypto");
  const tmp = path4 + "." + randomUUID2() + DB_TMP_SUFFIX;
  try {
    const raw = new sqlite.DatabaseSync(tmp, { timeout: DB_TIMEOUT_MS });
    try {
      applyMigrations(raw, 0, { privateFile: true });
    } finally {
      raw.close();
    }
    try {
      linkSync(tmp, path4);
    } catch (err) {
      const code = errCode(err);
      if (DB_LINK_DENIED_CODES.includes(code)) publishWithoutLink(tmp, path4);
      else if (code !== "EEXIST") throw err;
    }
  } finally {
    for (const suffix of ["", DB_WAL_SUFFIX, DB_SHM_SUFFIX]) rmSync(tmp + suffix, { force: true });
  }
}
function openWritable(sqlite, path4, inCall) {
  let raw = null;
  try {
    if (!existsSync(path4)) createAtomically(sqlite, path4);
    raw = new sqlite.DatabaseSync(path4, { timeout: DB_TIMEOUT_MS });
    applyMigrations(raw, readUserVersion(raw), { inCall });
    return raw;
  } catch (err) {
    if (raw) raw.close();
    throw err;
  }
}
function openReadOnly(sqlite, path4) {
  const raw = openReadOnlyHandle(sqlite, path4);
  try {
    const found = readUserVersion(raw);
    if (!readable(found)) throw new CtxError("SCHEMA_STALE", { found, want: SCHEMA_VERSION });
    return raw;
  } catch (err) {
    raw.close();
    throw err;
  }
}
async function openDb(project, opts) {
  if (isBelow(process.version, NODE_MIN)) throw new CtxError("NODE_TOO_OLD", { v: process.version, file: process.execPath });
  const sqlite = await loadSqlite();
  mkdirSync(project.projectDir, { recursive: true });
  const path4 = project.dbPath;
  const inCall = opts?.inCall === true && opts.readOnly !== true;
  if (inCall) await settled(path4);
  const sibling = existsSync(path4 + DB_WAL_SUFFIX) || existsSync(path4 + DB_SHM_SUFFIX);
  if (sibling && !existsSync(path4)) {
    throw new CtxError("DB_GONE");
  }
  try {
    let raw;
    if (opts?.readOnly === true) {
      if (!existsSync(path4)) openWritable(sqlite, path4, false).close();
      raw = openReadOnly(sqlite, path4);
    } else {
      raw = openWritable(sqlite, path4, opts?.inHook === true || inCall);
      if (inCall || opts?.inHook === true) {
        const at2 = readUserVersion(raw);
        if (inCall && at2 < SCHEMA_VERSION) markPending(path4, at2);
        if (!readable(at2)) {
          raw.close();
          throw new CtxError("STORE_MIGRATING", { found: at2, want: SCHEMA_VERSION });
        }
      }
    }
    return { raw, projectKey: project.projectKey, path: path4, ...opts?.readOnly === true ? { readOnly: true } : {} };
  } catch (err) {
    if (isCorrupt(err)) throw new CtxError("DB_CORRUPT");
    throw err;
  }
}
function withWrite(db, fn) {
  if (db.raw.isTransaction) return fn(db);
  db.raw.exec("BEGIN IMMEDIATE");
  try {
    const result = fn(db);
    db.raw.exec("COMMIT");
    return result;
  } catch (err) {
    if (db.raw.isTransaction) db.raw.exec("ROLLBACK");
    throw err;
  }
}
function closeDb(db) {
  if (db.readOnly !== true) {
    try {
      db.raw.exec("PRAGMA wal_checkpoint(PASSIVE)");
    } catch {
    }
  }
  try {
    db.raw.close();
  } catch {
  }
}
function inWrite(db, fn) {
  return db.raw.isTransaction ? fn(db) : withWrite(db, fn);
}
function metaGet(db, key) {
  const row = db.raw.prepare("SELECT value FROM meta WHERE key = ?").get(key);
  return row === void 0 ? null : row.value;
}
function metaSet(db, key, v) {
  inWrite(db, (h) => {
    h.raw.prepare("INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, v);
  });
}

// src/core/store/lost-bet.ts
function lostKey(sessionId, key) {
  return LOSTBET_META_PREFIX + sessionId + ":" + key;
}
function isLostBet(db, sessionId, key) {
  return sessionId !== "" && metaGet(db, lostKey(sessionId, key)) !== null;
}
function markLostBet(db, sessionId, key, reason, source) {
  if (sessionId === "" || key === "") return;
  try {
    metaSet(db, lostKey(sessionId, key), JSON.stringify({ at: Date.now(), reason, source }));
  } catch {
  }
}
function noteBet(db, sessionId, key, source) {
  if (sessionId === "" || key === "") return;
  try {
    metaSet(db, BET_META_PREFIX + sessionId + ":" + key, source);
  } catch {
  }
}
function betKeyOfSource(db, sessionId, label, handle) {
  const key = betKeyOfLabel(label);
  if (key !== null || sessionId === "" || label.startsWith(SUBAGENT_SOURCE_PREFIX)) return key;
  const lo = BET_META_PREFIX + sessionId + ":";
  const row = db.raw.prepare("SELECT key FROM meta WHERE key >= ? AND key < ? AND value = ? LIMIT 1").get(lo, BET_META_PREFIX + sessionId + ";", handle);
  return row === void 0 ? null : row.key.slice(lo.length);
}
function betKeyOfLabel(label) {
  if (label.startsWith(SUBAGENT_SOURCE_PREFIX)) return null;
  const hash = label.lastIndexOf("#");
  if (hash <= 0) return null;
  const stem = label.slice(0, hash);
  const colon = stem.indexOf(":");
  if (colon <= 0) return null;
  if (colon + 1 < stem.length || stem.startsWith(MCP_SERVER_TOOL_PREFIX)) return stem;
  return null;
}

// src/core/store/words.ts
var WORD_RANGES = Object.freeze([
  170,
  170,
  178,
  179,
  181,
  181,
  185,
  186,
  188,
  190,
  192,
  214,
  216,
  246,
  248,
  705,
  710,
  721,
  736,
  740,
  748,
  748,
  750,
  750,
  880,
  884,
  886,
  887,
  890,
  893,
  895,
  895,
  902,
  902,
  904,
  906,
  908,
  908,
  910,
  929,
  931,
  1013,
  1015,
  1153,
  1162,
  1327,
  1329,
  1366,
  1369,
  1369,
  1376,
  1416,
  1488,
  1514,
  1519,
  1522,
  1568,
  1610,
  1632,
  1641,
  1646,
  1647,
  1649,
  1747,
  1749,
  1749,
  1765,
  1766,
  1774,
  1788,
  1791,
  1791,
  1808,
  1808,
  1810,
  1839,
  1869,
  1957,
  1969,
  1969,
  1984,
  2026,
  2036,
  2037,
  2042,
  2042,
  2048,
  2069,
  2074,
  2074,
  2084,
  2084,
  2088,
  2088,
  2112,
  2136,
  2144,
  2154,
  2160,
  2183,
  2185,
  2191,
  2208,
  2249,
  2308,
  2361,
  2365,
  2365,
  2384,
  2384,
  2392,
  2401,
  2406,
  2415,
  2417,
  2432,
  2437,
  2444,
  2447,
  2448,
  2451,
  2472,
  2474,
  2480,
  2482,
  2482,
  2486,
  2489,
  2493,
  2493,
  2510,
  2510,
  2524,
  2525,
  2527,
  2529,
  2534,
  2545,
  2548,
  2553,
  2556,
  2556,
  2565,
  2570,
  2575,
  2576,
  2579,
  2600,
  2602,
  2608,
  2610,
  2611,
  2613,
  2614,
  2616,
  2617,
  2649,
  2652,
  2654,
  2654,
  2662,
  2671,
  2674,
  2676,
  2693,
  2701,
  2703,
  2705,
  2707,
  2728,
  2730,
  2736,
  2738,
  2739,
  2741,
  2745,
  2749,
  2749,
  2768,
  2768,
  2784,
  2785,
  2790,
  2799,
  2809,
  2809,
  2821,
  2828,
  2831,
  2832,
  2835,
  2856,
  2858,
  2864,
  2866,
  2867,
  2869,
  2873,
  2877,
  2877,
  2908,
  2909,
  2911,
  2913,
  2918,
  2927,
  2929,
  2935,
  2947,
  2947,
  2949,
  2954,
  2958,
  2960,
  2962,
  2965,
  2969,
  2970,
  2972,
  2972,
  2974,
  2975,
  2979,
  2980,
  2984,
  2986,
  2990,
  3001,
  3024,
  3024,
  3046,
  3058,
  3077,
  3084,
  3086,
  3088,
  3090,
  3112,
  3114,
  3129,
  3133,
  3133,
  3160,
  3162,
  3164,
  3165,
  3168,
  3169,
  3174,
  3183,
  3192,
  3198,
  3200,
  3200,
  3205,
  3212,
  3214,
  3216,
  3218,
  3240,
  3242,
  3251,
  3253,
  3257,
  3261,
  3261,
  3292,
  3294,
  3296,
  3297,
  3302,
  3311,
  3313,
  3314,
  3332,
  3340,
  3342,
  3344,
  3346,
  3386,
  3389,
  3389,
  3406,
  3406,
  3412,
  3414,
  3416,
  3425,
  3430,
  3448,
  3450,
  3455,
  3461,
  3478,
  3482,
  3505,
  3507,
  3515,
  3517,
  3517,
  3520,
  3526,
  3558,
  3567,
  3585,
  3632,
  3634,
  3635,
  3648,
  3654,
  3664,
  3673,
  3713,
  3714,
  3716,
  3716,
  3718,
  3722,
  3724,
  3747,
  3749,
  3749,
  3751,
  3760,
  3762,
  3763,
  3773,
  3773,
  3776,
  3780,
  3782,
  3782,
  3792,
  3801,
  3804,
  3807,
  3840,
  3840,
  3872,
  3891,
  3904,
  3911,
  3913,
  3948,
  3976,
  3980,
  4096,
  4138,
  4159,
  4169,
  4176,
  4181,
  4186,
  4189,
  4193,
  4193,
  4197,
  4198,
  4206,
  4208,
  4213,
  4225,
  4238,
  4238,
  4240,
  4249,
  4256,
  4293,
  4295,
  4295,
  4301,
  4301,
  4304,
  4346,
  4348,
  4680,
  4682,
  4685,
  4688,
  4694,
  4696,
  4696,
  4698,
  4701,
  4704,
  4744,
  4746,
  4749,
  4752,
  4784,
  4786,
  4789,
  4792,
  4798,
  4800,
  4800,
  4802,
  4805,
  4808,
  4822,
  4824,
  4880,
  4882,
  4885,
  4888,
  4954,
  4969,
  4988,
  4992,
  5007,
  5024,
  5109,
  5112,
  5117,
  5121,
  5740,
  5743,
  5759,
  5761,
  5786,
  5792,
  5866,
  5870,
  5880,
  5888,
  5905,
  5919,
  5937,
  5952,
  5969,
  5984,
  5996,
  5998,
  6e3,
  6016,
  6067,
  6103,
  6103,
  6108,
  6108,
  6112,
  6121,
  6128,
  6137,
  6160,
  6169,
  6176,
  6264,
  6272,
  6276,
  6279,
  6312,
  6314,
  6314,
  6320,
  6389,
  6400,
  6430,
  6470,
  6509,
  6512,
  6516,
  6528,
  6571,
  6576,
  6601,
  6608,
  6618,
  6656,
  6678,
  6688,
  6740,
  6784,
  6793,
  6800,
  6809,
  6823,
  6823,
  6917,
  6963,
  6981,
  6988,
  6992,
  7001,
  7043,
  7072,
  7086,
  7141,
  7168,
  7203,
  7232,
  7241,
  7245,
  7293,
  7296,
  7306,
  7312,
  7354,
  7357,
  7359,
  7401,
  7404,
  7406,
  7411,
  7413,
  7414,
  7418,
  7418,
  7424,
  7615,
  7680,
  7957,
  7960,
  7965,
  7968,
  8005,
  8008,
  8013,
  8016,
  8023,
  8025,
  8025,
  8027,
  8027,
  8029,
  8029,
  8031,
  8061,
  8064,
  8116,
  8118,
  8124,
  8126,
  8126,
  8130,
  8132,
  8134,
  8140,
  8144,
  8147,
  8150,
  8155,
  8160,
  8172,
  8178,
  8180,
  8182,
  8188,
  8304,
  8305,
  8308,
  8313,
  8319,
  8329,
  8336,
  8348,
  8450,
  8450,
  8455,
  8455,
  8458,
  8467,
  8469,
  8469,
  8473,
  8477,
  8484,
  8484,
  8486,
  8486,
  8488,
  8488,
  8490,
  8493,
  8495,
  8505,
  8508,
  8511,
  8517,
  8521,
  8526,
  8526,
  8528,
  8585,
  9312,
  9371,
  9450,
  9471,
  10102,
  10131,
  11264,
  11492,
  11499,
  11502,
  11506,
  11507,
  11517,
  11517,
  11520,
  11557,
  11559,
  11559,
  11565,
  11565,
  11568,
  11623,
  11631,
  11631,
  11648,
  11670,
  11680,
  11686,
  11688,
  11694,
  11696,
  11702,
  11704,
  11710,
  11712,
  11718,
  11720,
  11726,
  11728,
  11734,
  11736,
  11742,
  11823,
  11823,
  12293,
  12295,
  12321,
  12329,
  12337,
  12341,
  12344,
  12348,
  12353,
  12438,
  12445,
  12447,
  12449,
  12538,
  12540,
  12543,
  12549,
  12591,
  12593,
  12686,
  12690,
  12693,
  12704,
  12735,
  12784,
  12799,
  12832,
  12841,
  12872,
  12879,
  12881,
  12895,
  12928,
  12937,
  12977,
  12991,
  13312,
  19903,
  19968,
  42124,
  42192,
  42237,
  42240,
  42508,
  42512,
  42539,
  42560,
  42606,
  42623,
  42653,
  42656,
  42735,
  42775,
  42783,
  42786,
  42888,
  42891,
  42972,
  42993,
  43009,
  43011,
  43013,
  43015,
  43018,
  43020,
  43042,
  43056,
  43061,
  43072,
  43123,
  43138,
  43187,
  43216,
  43225,
  43250,
  43255,
  43259,
  43259,
  43261,
  43262,
  43264,
  43301,
  43312,
  43334,
  43360,
  43388,
  43396,
  43442,
  43471,
  43481,
  43488,
  43492,
  43494,
  43518,
  43520,
  43560,
  43584,
  43586,
  43588,
  43595,
  43600,
  43609,
  43616,
  43638,
  43642,
  43642,
  43646,
  43695,
  43697,
  43697,
  43701,
  43702,
  43705,
  43709,
  43712,
  43712,
  43714,
  43714,
  43739,
  43741,
  43744,
  43754,
  43762,
  43764,
  43777,
  43782,
  43785,
  43790,
  43793,
  43798,
  43808,
  43814,
  43816,
  43822,
  43824,
  43866,
  43868,
  43881,
  43888,
  44002,
  44016,
  44025,
  44032,
  55203,
  55216,
  55238,
  55243,
  55291,
  63744,
  64109,
  64112,
  64217,
  64256,
  64262,
  64275,
  64279,
  64285,
  64285,
  64287,
  64296,
  64298,
  64310,
  64312,
  64316,
  64318,
  64318,
  64320,
  64321,
  64323,
  64324,
  64326,
  64433,
  64467,
  64829,
  64848,
  64911,
  64914,
  64967,
  65008,
  65019,
  65136,
  65140,
  65142,
  65276,
  65296,
  65305,
  65313,
  65338,
  65345,
  65370,
  65382,
  65470,
  65474,
  65479,
  65482,
  65487,
  65490,
  65495,
  65498,
  65500,
  65536,
  65547,
  65549,
  65574,
  65576,
  65594,
  65596,
  65597,
  65599,
  65613,
  65616,
  65629,
  65664,
  65786,
  65799,
  65843,
  65856,
  65912,
  65930,
  65931,
  66176,
  66204,
  66208,
  66256,
  66273,
  66299,
  66304,
  66339,
  66349,
  66378,
  66384,
  66421,
  66432,
  66461,
  66464,
  66499,
  66504,
  66511,
  66513,
  66517,
  66560,
  66717,
  66720,
  66729,
  66736,
  66771,
  66776,
  66811,
  66816,
  66855,
  66864,
  66915,
  66928,
  66938,
  66940,
  66954,
  66956,
  66962,
  66964,
  66965,
  66967,
  66977,
  66979,
  66993,
  66995,
  67001,
  67003,
  67004,
  67008,
  67059,
  67072,
  67382,
  67392,
  67413,
  67424,
  67431,
  67456,
  67461,
  67463,
  67504,
  67506,
  67514,
  67584,
  67589,
  67592,
  67592,
  67594,
  67637,
  67639,
  67640,
  67644,
  67644,
  67647,
  67669,
  67672,
  67702,
  67705,
  67742,
  67751,
  67759,
  67808,
  67826,
  67828,
  67829,
  67835,
  67867,
  67872,
  67897,
  67904,
  67929,
  67968,
  68023,
  68028,
  68047,
  68050,
  68096,
  68112,
  68115,
  68117,
  68119,
  68121,
  68149,
  68160,
  68168,
  68192,
  68222,
  68224,
  68255,
  68288,
  68295,
  68297,
  68324,
  68331,
  68335,
  68352,
  68405,
  68416,
  68437,
  68440,
  68466,
  68472,
  68497,
  68521,
  68527,
  68608,
  68680,
  68736,
  68786,
  68800,
  68850,
  68858,
  68899,
  68912,
  68921,
  68928,
  68965,
  68975,
  68997,
  69216,
  69246,
  69248,
  69289,
  69296,
  69297,
  69314,
  69319,
  69376,
  69415,
  69424,
  69445,
  69457,
  69460,
  69488,
  69505,
  69552,
  69579,
  69600,
  69622,
  69635,
  69687,
  69714,
  69743,
  69745,
  69746,
  69749,
  69749,
  69763,
  69807,
  69840,
  69864,
  69872,
  69881,
  69891,
  69926,
  69942,
  69951,
  69956,
  69956,
  69959,
  69959,
  69968,
  70002,
  70006,
  70006,
  70019,
  70066,
  70081,
  70084,
  70096,
  70106,
  70108,
  70108,
  70113,
  70132,
  70144,
  70161,
  70163,
  70187,
  70207,
  70208,
  70272,
  70278,
  70280,
  70280,
  70282,
  70285,
  70287,
  70301,
  70303,
  70312,
  70320,
  70366,
  70384,
  70393,
  70405,
  70412,
  70415,
  70416,
  70419,
  70440,
  70442,
  70448,
  70450,
  70451,
  70453,
  70457,
  70461,
  70461,
  70480,
  70480,
  70493,
  70497,
  70528,
  70537,
  70539,
  70539,
  70542,
  70542,
  70544,
  70581,
  70583,
  70583,
  70609,
  70609,
  70611,
  70611,
  70656,
  70708,
  70727,
  70730,
  70736,
  70745,
  70751,
  70753,
  70784,
  70831,
  70852,
  70853,
  70855,
  70855,
  70864,
  70873,
  71040,
  71086,
  71128,
  71131,
  71168,
  71215,
  71236,
  71236,
  71248,
  71257,
  71296,
  71338,
  71352,
  71352,
  71360,
  71369,
  71376,
  71395,
  71424,
  71450,
  71472,
  71483,
  71488,
  71494,
  71680,
  71723,
  71840,
  71922,
  71935,
  71942,
  71945,
  71945,
  71948,
  71955,
  71957,
  71958,
  71960,
  71983,
  71999,
  71999,
  72001,
  72001,
  72016,
  72025,
  72096,
  72103,
  72106,
  72144,
  72161,
  72161,
  72163,
  72163,
  72192,
  72192,
  72203,
  72242,
  72250,
  72250,
  72272,
  72272,
  72284,
  72329,
  72349,
  72349,
  72368,
  72440,
  72640,
  72672,
  72688,
  72697,
  72704,
  72712,
  72714,
  72750,
  72768,
  72768,
  72784,
  72812,
  72818,
  72847,
  72960,
  72966,
  72968,
  72969,
  72971,
  73008,
  73030,
  73030,
  73040,
  73049,
  73056,
  73061,
  73063,
  73064,
  73066,
  73097,
  73112,
  73112,
  73120,
  73129,
  73136,
  73179,
  73184,
  73193,
  73440,
  73458,
  73474,
  73474,
  73476,
  73488,
  73490,
  73523,
  73552,
  73561,
  73648,
  73648,
  73664,
  73684,
  73728,
  74649,
  74752,
  74862,
  74880,
  75075,
  77712,
  77808,
  77824,
  78895,
  78913,
  78918,
  78944,
  82938,
  82944,
  83526,
  90368,
  90397,
  90416,
  90425,
  92160,
  92728,
  92736,
  92766,
  92768,
  92777,
  92784,
  92862,
  92864,
  92873,
  92880,
  92909,
  92928,
  92975,
  92992,
  92995,
  93008,
  93017,
  93019,
  93025,
  93027,
  93047,
  93053,
  93071,
  93504,
  93548,
  93552,
  93561,
  93760,
  93846,
  93856,
  93880,
  93883,
  93907,
  93952,
  94026,
  94032,
  94032,
  94099,
  94111,
  94176,
  94177,
  94179,
  94179,
  94194,
  94198,
  94208,
  101589,
  101631,
  101662,
  101760,
  101874,
  110576,
  110579,
  110581,
  110587,
  110589,
  110590,
  110592,
  110882,
  110898,
  110898,
  110928,
  110930,
  110933,
  110933,
  110948,
  110951,
  110960,
  111355,
  113664,
  113770,
  113776,
  113788,
  113792,
  113800,
  113808,
  113817,
  118e3,
  118009,
  119488,
  119507,
  119520,
  119539,
  119648,
  119672,
  119808,
  119892,
  119894,
  119964,
  119966,
  119967,
  119970,
  119970,
  119973,
  119974,
  119977,
  119980,
  119982,
  119993,
  119995,
  119995,
  119997,
  120003,
  120005,
  120069,
  120071,
  120074,
  120077,
  120084,
  120086,
  120092,
  120094,
  120121,
  120123,
  120126,
  120128,
  120132,
  120134,
  120134,
  120138,
  120144,
  120146,
  120485,
  120488,
  120512,
  120514,
  120538,
  120540,
  120570,
  120572,
  120596,
  120598,
  120628,
  120630,
  120654,
  120656,
  120686,
  120688,
  120712,
  120714,
  120744,
  120746,
  120770,
  120772,
  120779,
  120782,
  120831,
  122624,
  122654,
  122661,
  122666,
  122928,
  122989,
  123136,
  123180,
  123191,
  123197,
  123200,
  123209,
  123214,
  123214,
  123536,
  123565,
  123584,
  123627,
  123632,
  123641,
  124112,
  124139,
  124144,
  124153,
  124368,
  124397,
  124400,
  124410,
  124608,
  124638,
  124640,
  124642,
  124644,
  124645,
  124647,
  124653,
  124656,
  124660,
  124670,
  124671,
  124896,
  124902,
  124904,
  124907,
  124909,
  124910,
  124912,
  124926,
  124928,
  125124,
  125127,
  125135,
  125184,
  125251,
  125259,
  125259,
  125264,
  125273,
  126065,
  126123,
  126125,
  126127,
  126129,
  126132,
  126209,
  126253,
  126255,
  126269,
  126464,
  126467,
  126469,
  126495,
  126497,
  126498,
  126500,
  126500,
  126503,
  126503,
  126505,
  126514,
  126516,
  126519,
  126521,
  126521,
  126523,
  126523,
  126530,
  126530,
  126535,
  126535,
  126537,
  126537,
  126539,
  126539,
  126541,
  126543,
  126545,
  126546,
  126548,
  126548,
  126551,
  126551,
  126553,
  126553,
  126555,
  126555,
  126557,
  126557,
  126559,
  126559,
  126561,
  126562,
  126564,
  126564,
  126567,
  126570,
  126572,
  126578,
  126580,
  126583,
  126585,
  126588,
  126590,
  126590,
  126592,
  126601,
  126603,
  126619,
  126625,
  126627,
  126629,
  126633,
  126635,
  126651,
  127232,
  127244,
  130032,
  130041,
  131072,
  173791,
  173824,
  178205,
  178208,
  183981,
  183984,
  191456,
  191472,
  192093,
  194560,
  195101,
  196608,
  201546,
  201552,
  210041
]);

// src/core/store/fts.ts
var INSERT_SOURCE = `
INSERT INTO sources(session_id, worktree, agent, kind, label, bytes_total, chunk_count, created_ts, created_at, accessed_ts)
VALUES (:session_id, :worktree, :agent, :kind, :label, :bytes_total, :chunk_count, :created_ts, :created_at, :created_ts)
RETURNING id`;
var INSERT_CHUNK = `
INSERT INTO chunks(source_id, session_id, worktree, agent, ord, body, title) VALUES (?, ?, ?, ?, ?, ?, ?)`;
var TITLE_WEIGHT = 1;
var RAW_LABEL_SUFFIX = " (raw)";
var NOT_RAW = `AND (:source IS NOT NULL OR substr(s.label, -${RAW_LABEL_SUFFIX.length}) <> '${RAW_LABEL_SUFFIX}')`;
var PORTER_MATCH = `
  SELECT chunks.rowid AS rid, chunks.source_id AS source_id, chunks.session_id AS session_id,
         chunks.worktree AS worktree, chunks.ord AS ord, s.created_ts AS created_ts,
         bm25(chunks, 0, 0, 0, 0, 0, 1.0, ${TITLE_WEIGHT}) AS bm,
         (chunks.rowid IN (SELECT rowid FROM chunks WHERE chunks MATCH :all)) AS full
  FROM chunks JOIN sources s ON s.id = chunks.source_id
  WHERE chunks MATCH :match
    AND (:scope <> 'session' OR chunks.session_id = :session_id)
    AND (:scope <> 'worktree' OR chunks.worktree = :worktree)
    AND (:source IS NULL OR s.label = :source)
    AND (:ids IS NULL OR s.id IN (SELECT value FROM json_each(:ids)))
    ${NOT_RAW}`;
var PORTER_ORDER = `
ORDER BY (session_id = :session_id) DESC, (worktree = :worktree) DESC, full DESC, score DESC, source_id DESC, ord ASC`;
var PORTER_RANK_PROJECT = `
WITH m AS (${PORTER_MATCH}
), r AS (
  SELECT *,
         ROW_NUMBER() OVER (ORDER BY full DESC, bm ASC, source_id DESC, ord ASC) AS rank_a,
         ROW_NUMBER() OVER (ORDER BY created_ts DESC, source_id DESC, ord ASC) AS rank_b
  FROM m
)
SELECT rid, source_id, session_id, worktree, ord, full, 1.0 / (:k + rank_a) + 1.0 / (:k + rank_b) AS score
FROM r${PORTER_ORDER}`;
var PORTER_RANK_BM25 = `
WITH m AS (${PORTER_MATCH}
)
SELECT rid, source_id, session_id, worktree, ord, full, -bm AS score
FROM m${PORTER_ORDER}`;
var TRI_RANK = `
SELECT t.rowid AS rid, c.source_id AS source_id, c.session_id AS session_id, c.worktree AS worktree, c.ord AS ord
FROM chunks_tri t JOIN chunks c ON c.rowid = t.rowid JOIN sources s ON s.id = c.source_id
WHERE chunks_tri MATCH :match
  AND (:scope <> 'session' OR c.session_id = :session_id)
  AND (:scope <> 'worktree' OR c.worktree = :worktree)
  AND (:source IS NULL OR s.label = :source)
  AND (:ids IS NULL OR s.id IN (SELECT value FROM json_each(:ids)))
  ${NOT_RAW}
ORDER BY bm25(chunks_tri, 1.0, ${TITLE_WEIGHT}) ASC, c.source_id DESC, c.ord ASC`;
var INSERT_TRI = "INSERT INTO chunks_tri(rowid, body, title) VALUES (?, ?, ?)";
function ftsInsert(db, src, chunks) {
  const id = reserveSource(db, src, chunks);
  insertChunks(db, id, src, chunks);
  return id;
}
function reserveSource(db, src, chunks) {
  let total = 0;
  for (const c of chunks) total += c.bytes;
  return withWrite(db, (h) => {
    const row = h.raw.prepare(INSERT_SOURCE).get({
      session_id: src.sessionId,
      worktree: src.worktree,
      agent: src.agent,
      kind: src.kind,
      label: src.label,
      bytes_total: total,
      chunk_count: chunks.length,
      created_ts: src.createdAt,
      created_at: new Date(src.createdAt).toISOString()
    });
    const id = Number(row.id);
    if (src.bet !== void 0) noteBet(h, src.sessionId, src.bet, sourceHandle(id));
    return id;
  });
}
function insertChunks(db, id, src, chunks) {
  const batches = [];
  let batch = [];
  let batchBytes = 0;
  for (const c of chunks) {
    if (batch.length > 0 && batchBytes + c.bytes > INDEX_WRITE_CHUNK) {
      batches.push(batch);
      batch = [];
      batchBytes = 0;
    }
    batch.push(c);
    batchBytes += c.bytes;
  }
  if (batch.length > 0) batches.push(batch);
  for (const rows of batches) {
    withWrite(db, (h) => {
      const ins = h.raw.prepare(INSERT_CHUNK);
      const tri = h.raw.prepare(INSERT_TRI);
      let lo = Number.MAX_SAFE_INTEGER;
      let hi = 0;
      for (const c of rows) {
        const title = c.title ?? "";
        const rid = ins.run(id, src.sessionId, src.worktree, src.agent, c.ord, c.text, title).lastInsertRowid;
        tri.run(rid, c.text, title);
        const r = Number(rid);
        if (r < lo) lo = r;
        if (r > hi) hi = r;
      }
      if (rows.length > 0 && hasChunkSpan(h.raw)) h.raw.prepare(CHUNK_SPAN_SET).run(lo, lo, hi, hi, id);
    });
  }
}
var CHUNK_SPAN_SET = "UPDATE sources SET chunk_lo = min(coalesce(chunk_lo, ?), ?), chunk_hi = max(coalesce(chunk_hi, ?), ?) WHERE id = ?";
var CHUNK_SPAN_OF = "SELECT chunk_lo AS lo, chunk_hi AS hi, chunk_count AS n, (SELECT coalesce(sum(chunk_count), 0) FROM sources) AS total FROM sources WHERE id = ?";
var CHUNKS_IN_SPAN = `
WITH RECURSIVE span(rid) AS (SELECT :lo UNION ALL SELECT rid + 1 FROM span WHERE rid < :hi)
SELECT c.ord, c.body FROM span CROSS JOIN chunks c ON c.rowid = span.rid
WHERE c.source_id = :id ORDER BY CAST(c.ord AS INTEGER)`;
var CHUNKS_OF = "SELECT ord, body FROM chunks WHERE source_id = ? ORDER BY CAST(ord AS INTEGER)";
var spanColumn = /* @__PURE__ */ new WeakMap();
function hasChunkSpan(raw) {
  let has2 = spanColumn.get(raw);
  if (has2 === void 0) {
    has2 = raw.prepare("SELECT 1 AS x FROM pragma_table_info('sources') WHERE name = 'chunk_lo'").get() !== void 0;
    spanColumn.set(raw, has2);
  }
  return has2;
}
function sourceChunkRows(raw, id) {
  if (hasChunkSpan(raw)) {
    const span = raw.prepare(CHUNK_SPAN_OF).get(id);
    if (span !== void 0 && span.lo !== null && span.hi !== null && (Number(span.hi) - Number(span.lo) + 1) * CHUNK_SPAN_SCAN_SHARE <= Number(span.total)) {
      const rows = raw.prepare(CHUNKS_IN_SPAN).all({ lo: span.lo, hi: span.hi, id });
      if (rows.length === Number(span.n)) return rows;
    }
  }
  return raw.prepare(CHUNKS_OF).all(id);
}
var SPAN_ROWS = "WITH RECURSIVE span(rid) AS (SELECT :lo UNION ALL SELECT rid + 1 FROM span WHERE rid < :hi) SELECT rid FROM span";
var TRI_DELETE_SPAN = "INSERT INTO chunks_tri(chunks_tri, rowid, body, title) SELECT 'delete', c.rowid, c.body, c.title FROM (" + SPAN_ROWS + ") AS s CROSS JOIN chunks c ON c.rowid = s.rid WHERE c.source_id = :id";
var CHUNK_DELETE_SPAN = "DELETE FROM chunks WHERE rowid IN (" + SPAN_ROWS + ") AND source_id = :id";
function toMatch(q) {
  const words2 = [];
  let cur = "";
  for (const ch of q) {
    if (ch.trim() === "" || ch === "\0") {
      if (cur !== "") words2.push(cur);
      cur = "";
    } else {
      cur += ch === '"' ? '""' : ch;
    }
  }
  if (cur !== "") words2.push(cur);
  return words2.map((w) => `"${w}"*`).join(" ");
}
function toMatchAny(q) {
  const terms = new Set(toMatch(q).split(" ").filter((t) => t !== ""));
  return [...terms].join(" OR ");
}
var CJK_SCAN = `
SELECT c.rowid AS rid, c.source_id AS source_id, c.session_id AS session_id, c.worktree AS worktree, c.ord AS ord,
       (SELECT COUNT(*) FROM json_each(:words) w WHERE instr(c.body, w.value) > 0) = json_array_length(:words) AS full
FROM chunks c JOIN sources s ON s.id = c.source_id
WHERE EXISTS (SELECT 1 FROM json_each(:words) w WHERE instr(c.body, w.value) > 0)
  AND (:scope <> 'session' OR c.session_id = :session_id)
  AND (:scope <> 'worktree' OR c.worktree = :worktree)
  AND (:source IS NULL OR s.label = :source)
  AND (:ids IS NULL OR s.id IN (SELECT value FROM json_each(:ids)))
  ${NOT_RAW}
ORDER BY (c.session_id = :session_id) DESC, (c.worktree = :worktree) DESC, full DESC, c.source_id DESC, c.ord ASC
LIMIT :cap`;
var TL_SCOPE = `
    AND (:scope <> 'session' OR session_id = :session_id)
    AND (:scope <> 'worktree' OR worktree = :worktree)`;
var TL_EVENTS = `
WITH e AS (
  SELECT seq, kind, key, path, body, created_at FROM events
  WHERE created_at > :after${TL_SCOPE}
    AND (:source IS NULL OR kind = :source)
)
SELECT seq, kind, key, path, body, created_at FROM e
WHERE created_at <= IFNULL((SELECT created_at FROM e ORDER BY created_at, seq LIMIT 1 OFFSET :off), created_at)
ORDER BY created_at ASC, seq ASC`;
var TL_SOURCES = `
WITH s AS (
  SELECT id, label, created_ts FROM sources
  WHERE created_ts > :after${TL_SCOPE}
    AND (:source IS NULL OR label = :source)
    AND (:ids IS NULL OR id IN (SELECT value FROM json_each(:ids)))
    AND label <> :reserved
)
SELECT id, label, created_ts FROM s
WHERE created_ts <= IFNULL((SELECT created_ts FROM s ORDER BY created_ts, id LIMIT 1 OFFSET :off), created_ts)
ORDER BY created_ts ASC, id ASC`;
var TL_MORE = `
SELECT EXISTS(SELECT 1 FROM events WHERE created_at > :after${TL_SCOPE} AND (:source IS NULL OR kind = :source))
    OR EXISTS(SELECT 1 FROM sources WHERE created_ts > :after${TL_SCOPE} AND (:source IS NULL OR label = :source)
                 AND (:ids IS NULL OR id IN (SELECT value FROM json_each(:ids))) AND label <> :reserved) AS more`;
var RANK_DDL = `CREATE VIRTUAL TABLE r USING fts5(body, ${FTS_TOKENIZE}, content='')`;
var RANK_INSERT = "INSERT INTO r(rowid, body) VALUES (?, ?)";
var RANK_QUERY = "SELECT rowid AS id, bm25(r) AS bm FROM r WHERE r MATCH ?";
function rankTexts(texts, q, mode = "all") {
  const scores = texts.map(() => 0);
  const match = mode === "any" ? toMatchAny(q) : toMatch(q);
  if (match === "" || texts.length === 0) return scores;
  const sqlite = process.getBuiltinModule("node:sqlite");
  if (sqlite === void 0) throw new CtxError("NO_SQLITE");
  const mem = new sqlite.DatabaseSync(":memory:");
  try {
    mem.exec(RANK_DDL);
    const ins = mem.prepare(RANK_INSERT);
    mem.exec("BEGIN");
    for (let i = 0; i < texts.length; i++) ins.run(i + 1, texts[i]);
    mem.exec("COMMIT");
    for (const r of mem.prepare(RANK_QUERY).all(match)) {
      scores[Number(r.id) - 1] = -r.bm;
    }
    return scores;
  } finally {
    mem.close();
  }
}
var BASE36 = "0123456789abcdefghijklmnopqrstuvwxyz";
var SOURCE_ID_PREFIX = "s";
function sourceHandle(id) {
  return SOURCE_ID_PREFIX + id.toString(36);
}
function parseSourceHandle(s) {
  if (!s.startsWith(SOURCE_ID_PREFIX) || s.length <= SOURCE_ID_PREFIX.length || s.length > SOURCE_ID_PREFIX.length + SOURCE_HANDLE_MAX_DIGITS) return null;
  let n = 0;
  for (const ch of s.slice(SOURCE_ID_PREFIX.length)) {
    const d = BASE36.indexOf(ch);
    if (d < 0) return null;
    n = n * 36 + d;
  }
  return n > 0 && sourceHandle(n) === s ? n : null;
}
function groupDigits(n) {
  const s = String(Math.trunc(n));
  let out = "";
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ",";
    out += s[i];
  }
  return out;
}
function headBytes(s, max) {
  let out = "";
  let used = 0;
  for (const ch of s) {
    const n = Buffer.byteLength(ch, "utf8");
    if (used + n > max) break;
    out += ch;
    used += n;
  }
  return out;
}
function isLongLabel(label) {
  return Buffer.byteLength(label, "utf8") > ECHO_MAX_BYTES;
}
function labelPreview(label) {
  return "label (" + groupDigits(Buffer.byteLength(label, "utf8")) + " B): " + headBytes(label, LABEL_PREVIEW_BYTES) + "\u2026";
}
function shownLabel(label, id) {
  if (!isLongLabel(label)) return label;
  return (id === null ? "" : sourceHandle(id) + " ") + "[" + labelPreview(label) + "]";
}
var rankClock = { deadline: Number.POSITIVE_INFINITY, stopped: false };
var RANK_STOPPED = new Error("queryUnits: ranking past its deadline");

// src/core/index/select.ts
var READ_LABEL = "SELECT label FROM sources WHERE id = ?";
var SEP = "\n";
var SEP_BYTES = 1;
function selectChunks(db, sourceId, intent, budget, opts = {}) {
  const rows = sourceChunkRows(db.raw, sourceId);
  if (rows.length === 0) return { text: "", more: null };
  const chunks = rows.map((r) => ({ ord: Number(r.ord), text: r.body, bytes: Buffer.byteLength(r.body, "utf8") }));
  const row = db.raw.prepare(READ_LABEL).get(sourceId);
  return select(chunks, intent, budget, row?.label, void 0, opts);
}
function select(chunks, intent, budget, label, rankQuery, opts = {}) {
  if (chunks.length === 0) return { text: "", more: null };
  const texts = chunks.map((c) => c.text);
  let scores = rankQuery === void 0 ? rankTexts(texts, intent) : rankTexts(texts, rankQuery, "any");
  if (opts.anyWord === true && rankQuery === void 0 && scores.every((x) => x === 0)) scores = rankTexts(texts, intent, "any");
  const order = chunks.map((_, i) => i).sort((a, b) => scores[b] - scores[a] || chunks[b].ord - chunks[a].ord);
  const picked = [];
  let used = 0;
  let skipped = false;
  for (const i of order) {
    const cost = chunks[i].bytes + (picked.length > 0 ? SEP_BYTES : 0);
    if (picked.length === 0 && i === order[0] && scores[i] > 0 && opts.topBudget !== void 0 && cost > budget && cost <= opts.topBudget) {
      picked.push(chunks[i]);
      used += cost;
      continue;
    }
    if (used + cost > budget) {
      skipped = true;
      continue;
    }
    picked.push(chunks[i]);
    used += cost;
  }
  picked.sort((a, b) => a.ord - b.ord);
  const text = picked.map((c) => c.text).join(SEP);
  return { text, more: skipped ? moreLine(intent, label) : null };
}
function moreLine(intent, label) {
  const source = label === void 0 ? "" : ", source:" + JSON.stringify(label);
  const query = Buffer.byteLength(intent, "utf8") > ECHO_MAX_BYTES ? "..." : JSON.stringify(intent);
  return "ctx_search({queries:[" + query + "]" + source + "})";
}

// src/core/store/ordered-read.ts
var ORDERED_LINE_BACK = 512;
function bytes(s) {
  return Buffer.byteLength(s, "utf8");
}
function sourceText(db, id) {
  const rows = sourceChunkRows(db.raw, id);
  const parts2 = [];
  for (let i = 0; i < rows.length; i++) {
    const body = rows[i].body;
    parts2.push(body);
    if (i + 1 < rows.length && !body.endsWith("\n") && bytes(body) < MAX_CHUNK_BYTES - 3) parts2.push("\n\n");
  }
  return parts2.join("");
}
function pageStart(buf, offset) {
  let start = Math.min(offset, buf.length);
  while (start < buf.length && (buf[start] & 192) === 128) start++;
  return start;
}
function pageEnd(buf, start, cap, head2, more) {
  const total = buf.length;
  if (head2 + 1 + (total - start) <= cap) return total;
  let end = start + cap - head2 - 1 - more - 1;
  while (end > start && (buf[end] & 192) === 128) end--;
  const nl = buf.lastIndexOf(10, end - 1);
  if (nl >= start && nl + 1 > end - ORDERED_LINE_BACK) end = nl + 1;
  return end;
}

// src/core/policy/decide.ts
import { join as join6, resolve as resolve6 } from "node:path";

// src/core/policy/lexer.ts
var OPS = ["&&", "||", ";;", "|&", ";", "|", "&", "(", ")"];
var IO_BOTH = ["&>>", "&>"];
var IO_AFTER_FD = [">>", ">|", ">&", ">", "<<<", "<<-", "<<", "<&", "<>", "<"];
var DUP_SUFFIX = "&";
var HEREDOC = "<<";
var HEREDOC_STRIP = "<<-";
var NEWLINE_OP = ";";
var CRLF = "\r\n";
var LINE_CONT = "\\\n";
var LINE_CONT_CRLF = "\\\r\n";
var DOLLAR_PAREN = "$(";
var DOLLAR_BRACE = "${";
var ANSI_QUOTE = "$'";
var ARITH_OPEN = "((";
var ARITH_CLOSE = "))";
var COND_OPEN = "[[";
var COND_CLOSE = "]]";
var PROC_IN = "<(";
var PROC_OUT = ">(";
var ESCAPED = "\\x".length;
var BOUNDARY = " 	\n\r;&|()<>";
var BLANK = " 	\n\r";
var DQ_ESCAPABLE = '$`"\\\n';
var CASE_WORD = "case";
var ESAC_WORD = "esac";
function fail(st, end) {
  if (st.end === "complete") st.end = end;
}
function isDigit(c) {
  return c !== "" && c >= "0" && c <= "9";
}
function isAlpha(c) {
  return c !== "" && (c >= "a" && c <= "z" || c >= "A" && c <= "Z");
}
function isBoundary(c) {
  return c === "" || BOUNDARY.includes(c);
}
function isBlank(c) {
  return c !== "" && BLANK.includes(c);
}
function push(out, kind, text, start, end) {
  if (out !== null) out.push({ kind, text, start, end });
}
function skipSingle(st, i) {
  const j = st.s.indexOf("'", i + 1);
  if (j < 0) {
    fail(st, "unterminated-quote");
    return st.n;
  }
  return j + 1;
}
function skipAnsi(st, i) {
  let j = i + ANSI_QUOTE.length;
  while (j < st.n) {
    const c = st.s.charAt(j);
    if (c === "\\") {
      j += ESCAPED;
      continue;
    }
    if (c === "'") return j + 1;
    j++;
  }
  fail(st, "unterminated-quote");
  return st.n;
}
function skipDouble(st, i, depth) {
  let j = i + 1;
  while (j < st.n) {
    const c = st.s.charAt(j);
    const next = st.s.charAt(j + 1);
    if (c === "\\") {
      j += ESCAPED;
      continue;
    }
    if (c === '"') return j + 1;
    if (c === "$" && next === "(") {
      j = skipDollarParen(st, j, depth);
      continue;
    }
    if (c === "$" && next === "{") {
      j = skipBrace(st, j, depth);
      continue;
    }
    if (c === "`") {
      j = skipBacktick(st, j);
      continue;
    }
    j++;
  }
  fail(st, "unterminated-quote");
  return st.n;
}
function skipBacktick(st, i) {
  let j = i + 1;
  while (j < st.n) {
    const c = st.s.charAt(j);
    if (c === "\\") {
      j += ESCAPED;
      continue;
    }
    if (c === "`") return j + 1;
    j++;
  }
  return st.n;
}
function skipBrace(st, i, depth) {
  let j = i + DOLLAR_BRACE.length;
  let open = 0;
  while (j < st.n) {
    const c = st.s.charAt(j);
    const next = st.s.charAt(j + 1);
    if (c === "\\") {
      j += ESCAPED;
      continue;
    }
    if (c === "'") {
      j = skipSingle(st, j);
      continue;
    }
    if (c === '"') {
      j = skipDouble(st, j, depth);
      continue;
    }
    if (c === "$" && next === "(") {
      j = skipDollarParen(st, j, depth);
      continue;
    }
    if (c === "`") {
      j = skipBacktick(st, j);
      continue;
    }
    if (c === "{") open++;
    if (c === "}") {
      if (open === 0) return j + 1;
      open--;
    }
    j++;
  }
  return st.n;
}
function arithEnd(s, i) {
  let open = 0;
  let j = i + ARITH_OPEN.length;
  while (j < s.length) {
    const c = s.charAt(j);
    if (c === "(") open++;
    if (c === ")") {
      if (open === 0) return s.startsWith(ARITH_CLOSE, j) ? j + ARITH_CLOSE.length : -1;
      open--;
    }
    j++;
  }
  return -1;
}
function skipDollarParen(st, i, depth) {
  const open = i + DOLLAR_PAREN.length - 1;
  if (st.s.startsWith(ARITH_OPEN, open)) {
    const e = arithEnd(st.s, open);
    if (e > 0) return e;
  }
  return lexSpan(st, open + 1, true, depth + 1, null, null);
}
function condEnd(st, i, depth) {
  let j = i + COND_OPEN.length;
  let open = 0;
  while (j < st.n) {
    const c = st.s.charAt(j);
    const next = st.s.charAt(j + 1);
    if (c === "\\") {
      j += ESCAPED;
      continue;
    }
    if (c === "'") {
      j = skipSingle(st, j);
      continue;
    }
    if (c === '"') {
      j = skipDouble(st, j, depth);
      continue;
    }
    if (c === "$" && next === "(") {
      j = skipDollarParen(st, j, depth);
      continue;
    }
    if (c === "$" && next === "{") {
      j = skipBrace(st, j, depth);
      continue;
    }
    if (c === "`") {
      j = skipBacktick(st, j);
      continue;
    }
    const blankBefore = isBlank(st.s.charAt(j - 1));
    if (blankBefore && st.s.startsWith(COND_CLOSE, j) && isBoundary(st.s.charAt(j + COND_CLOSE.length))) {
      if (open === 0) return j + COND_CLOSE.length;
      open--;
      j += COND_CLOSE.length;
      continue;
    }
    if (blankBefore && st.s.startsWith(COND_OPEN, j) && isBlank(st.s.charAt(j + COND_OPEN.length))) {
      open++;
      j += COND_OPEN.length;
      continue;
    }
    j++;
  }
  return -1;
}
function ioAt(s, i) {
  let j = i;
  while (isDigit(s.charAt(j))) j++;
  if (j === i) {
    for (const op of IO_BOTH) if (s.startsWith(op, i)) return { end: i + op.length, op };
  }
  for (const op of IO_AFTER_FD) {
    if (!s.startsWith(op, j)) continue;
    let e = j + op.length;
    if (op.endsWith(DUP_SUFFIX)) {
      if (s.charAt(e) === "-") e++;
      else while (isDigit(s.charAt(e))) e++;
    }
    return { end: e, op };
  }
  return null;
}
function readWord(st, i, depth) {
  let j = i;
  while (j < st.n) {
    const c = st.s.charAt(j);
    const next = st.s.charAt(j + 1);
    if (BOUNDARY.includes(c)) break;
    if (c === "\\") {
      j += ESCAPED;
      continue;
    }
    if (c === "'") {
      j = skipSingle(st, j);
      continue;
    }
    if (c === '"') {
      j = skipDouble(st, j, depth);
      continue;
    }
    if (c === "$" && next === "'") {
      j = skipAnsi(st, j);
      continue;
    }
    if (c === "$" && next === "(") {
      j = skipDollarParen(st, j, depth);
      continue;
    }
    if (c === "$" && next === "{") {
      j = skipBrace(st, j, depth);
      continue;
    }
    if (c === "`") {
      j = skipBacktick(st, j);
      continue;
    }
    j++;
  }
  return Math.min(j, st.n);
}
function readBodies(st, i, pending2, out, bodies) {
  let at2 = i;
  for (const h of pending2) {
    const start = at2;
    let found = false;
    while (at2 < st.n) {
      const nl = st.s.indexOf("\n", at2);
      const lineEnd = nl < 0 ? st.n : nl;
      let line = st.s.slice(at2, lineEnd);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      at2 = nl < 0 ? st.n : nl + 1;
      if ((h.strip ? line.trim() : line) === h.tag) {
        found = true;
        break;
      }
    }
    if (out !== null && bodies !== null) bodies.push(out.length);
    push(out, "unhandled", st.s.slice(start, at2), start, at2);
    if (!found) {
      fail(st, "unterminated-heredoc");
      return st.n;
    }
  }
  pending2.length = 0;
  return at2;
}
function lexSpan(st, from, inParen, depth, out, bodies) {
  if (depth > MAX_NEST_DEPTH) {
    fail(st, "too-deep");
    return st.n;
  }
  const s = st.s;
  let i = from;
  let parens = 0;
  let cases = 0;
  let tagStrip = null;
  const pending2 = [];
  while (i < st.n) {
    const c = s.charAt(i);
    const next = s.charAt(i + 1);
    if (c === " " || c === "	") {
      i++;
      continue;
    }
    if (s.startsWith(LINE_CONT, i)) {
      i += LINE_CONT.length;
      continue;
    }
    if (s.startsWith(LINE_CONT_CRLF, i)) {
      i += LINE_CONT_CRLF.length;
      continue;
    }
    if (c === "\n" || c === "\r") {
      const start2 = i;
      i += s.startsWith(CRLF, i) ? CRLF.length : 1;
      push(out, "op", NEWLINE_OP, start2, i);
      tagStrip = null;
      if (pending2.length > 0) i = readBodies(st, i, pending2, out, bodies);
      continue;
    }
    if (c === "#") {
      while (i < st.n && s.charAt(i) !== "\n" && s.charAt(i) !== "\r") i++;
      continue;
    }
    if (s.startsWith(PROC_IN, i) || s.startsWith(PROC_OUT, i)) {
      const e = lexSpan(st, i + PROC_IN.length, true, depth + 1, null, null);
      push(out, "unhandled", s.slice(i, e), i, e);
      i = e;
      tagStrip = null;
      continue;
    }
    const io = ioAt(s, i);
    if (io !== null) {
      push(out, "io", s.slice(i, io.end), i, io.end);
      tagStrip = io.op === HEREDOC || io.op === HEREDOC_STRIP ? io.op === HEREDOC_STRIP : null;
      i = io.end;
      continue;
    }
    if (s.startsWith(COND_OPEN, i) && isBlank(s.charAt(i + COND_OPEN.length))) {
      const e = condEnd(st, i, depth);
      if (e > 0) {
        push(out, "unhandled", s.slice(i, e), i, e);
        i = e;
        tagStrip = null;
        continue;
      }
    }
    if (s.startsWith(ARITH_OPEN, i)) {
      const e = arithEnd(s, i);
      if (e > 0) {
        push(out, "unhandled", s.slice(i, e), i, e);
        i = e;
        tagStrip = null;
        continue;
      }
    }
    const op = OPS.find((o) => s.startsWith(o, i));
    if (op !== void 0) {
      if (inParen && op === "(") parens++;
      if (inParen && op === ")") {
        if (parens > 0) parens--;
        else if (cases === 0) return i + 1;
      }
      push(out, "op", op, i, i + op.length);
      i += op.length;
      tagStrip = null;
      continue;
    }
    if (c === "$" && next === "(" || c === "`") {
      const e = c === "`" ? skipBacktick(st, i) : skipDollarParen(st, i, depth);
      if (isBoundary(s.charAt(e))) {
        push(out, "unhandled", s.slice(i, e), i, e);
        i = e;
        tagStrip = null;
        continue;
      }
    }
    const start = i;
    i = readWord(st, i, depth);
    const text = s.slice(start, i);
    push(out, "word", text, start, i);
    if (tagStrip !== null) {
      pending2.push({ tag: dequote(text), strip: tagStrip });
      tagStrip = null;
    }
    if (inParen && text === CASE_WORD) cases++;
    if (inParen && text === ESAC_WORD && cases > 0) cases--;
  }
  if (pending2.length > 0) fail(st, "unterminated-heredoc");
  return st.n;
}
function scan(cmd) {
  const st = { s: cmd, n: cmd.length, end: "complete" };
  const tokens = [];
  const heredocBodies = [];
  lexSpan(st, 0, false, 0, tokens, heredocBodies);
  return { tokens, heredocBodies, end: st.end };
}
function lex(cmd) {
  return scan(cmd).tokens;
}
var ANSI_LETTERS = Object.freeze({
  a: "\x07",
  b: "\b",
  e: "\x1B",
  E: "\x1B",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "	",
  v: "\v",
  "\\": "\\",
  "'": "'",
  '"': '"',
  "?": "?"
});
var HEX_DIGITS = "0123456789abcdefABCDEF";
var OCTAL_DIGITS = "01234567";
function digitsAt(word, from, max, set) {
  let k = from;
  while (k < word.length && k - from < max && set.includes(word.charAt(k))) k++;
  return word.slice(from, k);
}
function ansiEscape(word, j) {
  const e = word.charAt(j + 1);
  if (Object.hasOwn(ANSI_LETTERS, e)) return { text: ANSI_LETTERS[e], end: j + ESCAPED };
  const hex = (max) => {
    const d = digitsAt(word, j + ESCAPED, max, HEX_DIGITS);
    if (d === "") return null;
    const cp = Number.parseInt(d, HEX_RADIX);
    return { text: cp <= MAX_CODE_POINT ? String.fromCodePoint(cp) : "", end: j + ESCAPED + d.length };
  };
  if (Object.hasOwn(ANSI_HEX_DIGITS, e)) return hex(ANSI_HEX_DIGITS[e]) ?? { text: "\\" + e, end: j + ESCAPED };
  if (e === "c" && j + ESCAPED < word.length) return { text: String.fromCharCode(word.charCodeAt(j + ESCAPED) & ANSI_CTRL_MASK), end: j + ESCAPED + 1 };
  const oct = digitsAt(word, j + 1, ANSI_OCTAL_DIGITS, OCTAL_DIGITS);
  if (oct !== "") return { text: String.fromCharCode(Number.parseInt(oct, OCTAL_RADIX) & BYTE_MASK), end: j + 1 + oct.length };
  return { text: "\\" + e, end: j + ESCAPED };
}
function dequote(word) {
  let out = "";
  let i = 0;
  const n = word.length;
  while (i < n) {
    const c = word.charAt(i);
    if (c === "\\") {
      out += word.charAt(i + 1);
      i += ESCAPED;
      continue;
    }
    if (c === "'") {
      const j = word.indexOf("'", i + 1);
      const e = j < 0 ? n : j;
      out += word.slice(i + 1, e);
      i = e + 1;
      continue;
    }
    if (c === "$" && word.charAt(i + 1) === "'") {
      let j = i + ANSI_QUOTE.length;
      while (j < n && word.charAt(j) !== "'") {
        if (word.charAt(j) === "\\") {
          const e = ansiEscape(word, j);
          out += e.text;
          j = e.end;
          continue;
        }
        out += word.charAt(j);
        j++;
      }
      i = j + 1;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      while (j < n && word.charAt(j) !== '"') {
        const e = word.charAt(j + 1);
        if (word.charAt(j) === "\\" && e !== "" && DQ_ESCAPABLE.includes(e)) {
          out += e;
          j += ESCAPED;
          continue;
        }
        out += word.charAt(j);
        j++;
      }
      i = j + 1;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}
function substitutions(text) {
  const st = { s: text, n: text.length, end: "complete" };
  const found = [];
  let inDouble = false;
  let i = 0;
  while (i < st.n) {
    const c = text.charAt(i);
    const next = text.charAt(i + 1);
    if (c === "\\") {
      i += ESCAPED;
      continue;
    }
    if (!inDouble && c === "'") {
      i = skipSingle(st, i);
      continue;
    }
    if (!inDouble && c === "$" && next === "'") {
      i = skipAnsi(st, i);
      continue;
    }
    if (c === '"') {
      inDouble = !inDouble;
      i++;
      continue;
    }
    if (c === "$" && next === "{") {
      i += DOLLAR_BRACE.length;
      continue;
    }
    const procIn = text.startsWith(PROC_IN, i);
    if (c === "$" && next === "(" || !inDouble && (procIn || text.startsWith(PROC_OUT, i))) {
      const open = i + 1;
      if (c === "$" && text.startsWith(ARITH_OPEN, open)) {
        if (arithEnd(text, open) > 0) {
          i = open + ARITH_OPEN.length;
          continue;
        }
      }
      const e = lexSpan(st, open + 1, true, 1, null, null);
      const bodyEnd = e > open + 1 && text.charAt(e - 1) === ")" ? e - 1 : e;
      found.push({ wrapper: c === "$" ? "$()" : procIn ? "<()" : ">()", body: text.slice(open + 1, bodyEnd) });
      i = e;
      continue;
    }
    if (c === "`") {
      const e = skipBacktick(st, i);
      const bodyEnd = e > i + 1 && text.charAt(e - 1) === "`" ? e - 1 : e;
      found.push({ wrapper: "`", body: text.slice(i + 1, bodyEnd) });
      i = e;
      continue;
    }
    i++;
  }
  return found;
}
function isAssignment(word) {
  const first = word.charAt(0);
  if (!(isAlpha(first) || first === "_")) return false;
  for (let i = 1; i < word.length; i++) {
    const c = word.charAt(i);
    if (c === "=") return true;
    if (c === "+" && word.charAt(i + 1) === "=") return true;
    if (!(isAlpha(c) || isDigit(c) || c === "_")) return false;
  }
  return false;
}

// src/core/policy/parse.ts
var SEPARATORS = [";", "&", "&&", "||"];
var PIPES = ["|", "|&"];
var SUBSHELL_OPEN = "(";
var SUBSHELL_CLOSE = ")";
var CASE_BREAK = ";;";
var FUNC_PARENS = ["(", ")"];
var NOT = "!";
function append(out, items) {
  for (const x of items) out.push(x);
}
var KW = Object.freeze({
  group: "{",
  groupEnd: "}",
  if: "if",
  then: "then",
  elif: "elif",
  else: "else",
  fi: "fi",
  while: "while",
  until: "until",
  for: "for",
  in: "in",
  do: "do",
  done: "done",
  case: "case",
  esac: "esac",
  function: "function",
  coproc: "coproc",
  select: "select"
});
var NO_STOP = [];
var COND_PREFIX = "[[";
var ARITH_PREFIX = "((";
var TO_FILE_OPS = [">", ">>", ">|", "&>", "&>>", ">&"];
var TARGET_OPS = [...TO_FILE_OPS, "<", "<>", "<<<", "<<", "<<-"];
var STDOUT_FDS = ["", "1"];
var STDOUT_ALIASES = ["-", "/dev/stdout", "/dev/stderr"];
var OPT = "-";
var LONG_OPT = "--";
var OPT_VALUE = "=";
var PATH_SEP = "/";
var WIN_PATH_SEP = "\\";
var EXT_SEP = ".";
var PATHEXT_SEP = ";";
var LAUNCHER_EXTS = PATHEXT_DEFAULT.toLowerCase().split(PATHEXT_SEP);
var OUTPUT_FLAGS = Object.freeze({
  curl: { short: "o", long: "--output" },
  wget: { short: "O", long: "--output-document" }
});
var SINK = Object.freeze({ head: "head", wc: "wc", grep: "grep", jq: "jq" });
var HEAD_BYTES = "-c";
var HEAD_BYTES_LONG = "--bytes";
var GREP_COUNT_SHORT = "c";
var GREP_COUNT_LONG = "--count";
var EMPTY4 = () => ({ cmds: [], simple: null });
var at = (p, k = 0) => p.toks[p.i + k];
var isOp = (t, text) => t !== void 0 && t.kind === "op" && t.text === text;
var isWord = (t, text) => t !== void 0 && t.kind === "word" && t.text === text;
var isDigit2 = (c) => c !== "" && c >= "0" && c <= "9";
var isWordChar = (c) => isDigit2(c) || c >= "a" && c <= "z" || c >= "A" && c <= "Z" || c === "_";
function baseName(word) {
  const k = word.lastIndexOf(PATH_SEP);
  return k >= 0 && k < word.length - 1 ? word.slice(k + 1) : word;
}
function toolName(argv0) {
  let name = argv0.toLowerCase();
  const k = Math.max(name.lastIndexOf(PATH_SEP), name.lastIndexOf(WIN_PATH_SEP));
  if (k >= 0 && k < name.length - 1) name = name.slice(k + 1);
  const dot = name.lastIndexOf(EXT_SEP);
  return dot > 0 && LAUNCHER_EXTS.includes(name.slice(dot)) ? name.slice(0, dot) : name;
}
function writesFile(argv0, args) {
  const flag = OUTPUT_FLAGS[toolName(argv0)];
  if (flag === void 0) return false;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === LONG_OPT) break;
    let value;
    if (a === flag.long) value = args[k + 1];
    else if (a.startsWith(flag.long + OPT_VALUE)) value = a.slice(flag.long.length + OPT_VALUE.length);
    else if (a.startsWith(OPT) && !a.startsWith(LONG_OPT)) {
      const pos = a.indexOf(flag.short, OPT.length);
      if (pos < 0) continue;
      value = pos + flag.short.length < a.length ? a.slice(pos + flag.short.length) : args[k + 1];
    } else continue;
    if (value !== void 0 && !STDOUT_ALIASES.includes(value)) return true;
  }
  return false;
}
function allDigits(s) {
  if (s === "") return false;
  for (const c of s) if (!isDigit2(c)) return false;
  return true;
}
function headBounded(args) {
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    let n;
    if (a === HEAD_BYTES || a === HEAD_BYTES_LONG) n = args[k + 1];
    else if (a.startsWith(HEAD_BYTES_LONG + OPT_VALUE)) n = a.slice(HEAD_BYTES_LONG.length + OPT_VALUE.length);
    else if (a.startsWith(HEAD_BYTES) && !a.startsWith(LONG_OPT)) n = a.slice(HEAD_BYTES.length);
    if (n !== void 0) return allDigits(n) && Number(n) <= OUTPUT_CAP;
  }
  return false;
}
function grepCounts(args) {
  for (const a of args) {
    if (a === LONG_OPT) return false;
    if (a === GREP_COUNT_LONG) return true;
    if (a.startsWith(OPT) && !a.startsWith(LONG_OPT) && a.includes(GREP_COUNT_SHORT)) return true;
  }
  return false;
}
function jqPath(s) {
  if (!s.startsWith(JQ_WHITELIST.fieldSep)) return false;
  for (const seg of s.slice(JQ_WHITELIST.fieldSep.length).split(JQ_WHITELIST.fieldSep)) {
    if (seg === "") return false;
    for (const c of seg) if (!isWordChar(c)) return false;
  }
  return true;
}
function jqWhitelisted(filter) {
  const s = filter.trim();
  if (s === JQ_WHITELIST.identity || s === JQ_WHITELIST.length) return true;
  const bar = s.indexOf(JQ_WHITELIST.pipeLength.charAt(0));
  if (bar < 0) return jqPath(s);
  const left = s.slice(0, bar).trim();
  const right = JQ_WHITELIST.pipeLength.slice(1).trim();
  return (left === JQ_WHITELIST.identity || jqPath(left)) && s.slice(bar + 1).trim() === right;
}
function isBoundedSink(c) {
  const name = toolName(c.argv0);
  if (name === SINK.wc) return true;
  if (name === SINK.head) return headBounded(c.args);
  if (name === SINK.grep) return grepCounts(c.args);
  if (name === SINK.jq) {
    const positional = c.args.filter((a) => !a.startsWith(OPT));
    return positional.length === 1 && jqWhitelisted(positional[0]);
  }
  return false;
}
function carrier(raw) {
  if (substitutions(raw).length === 0) return [];
  return [{ argv0: "", args: [], redirectsToFile: false, endsInBoundedSink: false, raw }];
}
function carrierOf(p, from, to) {
  if (to <= from) return [];
  return carrier(p.src.slice(p.toks[from].start, p.toks[to - 1].end));
}
function tag(cmds, name) {
  for (const c of cmds) if (c.insideConstruct === void 0) c.insideConstruct = name;
}
function splitIo(text) {
  let k = 0;
  while (isDigit2(text.charAt(k))) k++;
  return { fd: text.slice(0, k), op: text.slice(k) };
}
function ioRedirect(p) {
  const io = splitIo(p.toks[p.i].text);
  p.i++;
  if (!TARGET_OPS.includes(io.op)) return false;
  const target = at(p);
  if (target === void 0 || target.kind === "op" || target.kind === "io") return false;
  p.i++;
  return TO_FILE_OPS.includes(io.op) && STDOUT_FDS.includes(io.fd) && !STDOUT_ALIASES.includes(dequote(target.text));
}
function trailingRedirects(p) {
  let toFile = false;
  while (at(p)?.kind === "io") toFile = ioRedirect(p) || toFile;
  return toFile;
}
function skipSeparators(p) {
  while (at(p)?.kind === "op" && SEPARATORS.includes(at(p)?.text ?? "")) p.i++;
}
function compound(p, body) {
  p.depth++;
  if (p.depth > MAX_NEST_DEPTH) {
    p.err = "nesting-too-deep";
    return EMPTY4();
  }
  const cmds = body();
  p.depth--;
  if (trailingRedirects(p)) for (const c of cmds) c.redirectsToFile = true;
  return { cmds, simple: null };
}
function doBlock(p) {
  skipSeparators(p);
  if (!isWord(at(p), KW.do)) return [];
  p.i++;
  const body = list(p, [KW.done]);
  if (isWord(at(p), KW.done)) p.i++;
  return body;
}
function ifBody(p) {
  p.i++;
  const out = list(p, [KW.then]);
  while (p.err === null) {
    const t = at(p);
    if (isWord(t, KW.then) || isWord(t, KW.else)) {
      p.i++;
      append(out, list(p, [KW.elif, KW.else, KW.fi]));
      continue;
    }
    if (isWord(t, KW.elif)) {
      p.i++;
      append(out, list(p, [KW.then]));
      continue;
    }
    if (isWord(t, KW.fi)) p.i++;
    break;
  }
  return out;
}
function loopBody(p) {
  p.i++;
  const out = list(p, [KW.do]);
  append(out, doBlock(p));
  return out;
}
function forBody(p) {
  p.i++;
  const out = [];
  const t = at(p);
  if (t?.kind === "unhandled") p.i++;
  else {
    if (t?.kind === "word") p.i++;
    if (isWord(at(p), KW.in)) {
      p.i++;
      const from = p.i;
      while ((at(p)?.kind === "word" || at(p)?.kind === "unhandled") && !isWord(at(p), KW.do)) p.i++;
      append(out, carrierOf(p, from, p.i));
    }
  }
  append(out, doBlock(p));
  return out;
}
function caseBody(p) {
  p.i++;
  const out = [];
  const subject = at(p);
  if (subject !== void 0 && subject.kind !== "op" && subject.kind !== "io") {
    p.i++;
    append(out, carrierOf(p, p.i - 1, p.i));
  }
  if (isWord(at(p), KW.in)) p.i++;
  while (p.i < p.toks.length && p.err === null) {
    const t = p.toks[p.i];
    if (p.bodies.has(p.i) || t.kind === "op" && (SEPARATORS.includes(t.text) || t.text === CASE_BREAK)) {
      p.i++;
      continue;
    }
    if (isWord(t, KW.esac)) {
      p.i++;
      break;
    }
    if (isOp(t, SUBSHELL_OPEN)) p.i++;
    while (p.i < p.toks.length && !isOp(at(p), SUBSHELL_CLOSE)) {
      const pt = p.toks[p.i];
      if (pt.kind === "op" && !PIPES.includes(pt.text)) break;
      p.i++;
    }
    if (!isOp(at(p), SUBSHELL_CLOSE)) break;
    p.i++;
    const body = list(p, [KW.esac]);
    tag(body, KW.case);
    append(out, body);
  }
  return out;
}
function functionBody(p, name) {
  skipSeparators(p);
  const el = element(p);
  tag(el.cmds, name);
  return { cmds: el.cmds, simple: null };
}
function hasFuncParens(p, from) {
  return FUNC_PARENS.every((text, k) => isOp(p.toks[from + k], text));
}
function simple(p) {
  const first = p.i;
  const words2 = [];
  let toFile = false;
  while (p.i < p.toks.length) {
    const t = p.toks[p.i];
    if (t.kind === "op") break;
    if (t.kind === "io") {
      toFile = ioRedirect(p) || toFile;
      continue;
    }
    if (words2.length === 0 && t.kind === "word" && isAssignment(t.text)) {
      p.i++;
      const open = at(p);
      if (t.text.endsWith(OPT_VALUE) && open !== void 0 && isOp(open, SUBSHELL_OPEN) && open.start === t.end) {
        let parens = 0;
        while (p.i < p.toks.length) {
          const a = p.toks[p.i];
          p.i++;
          if (isOp(a, SUBSHELL_OPEN)) parens++;
          if (isOp(a, SUBSHELL_CLOSE) && --parens === 0) break;
        }
      }
      continue;
    }
    words2.push(t);
    p.i++;
  }
  if (p.i === first) return EMPTY4();
  const raw = p.src.slice(p.toks[first].start, p.toks[p.i - 1].end);
  if (words2.length === 0) return { cmds: carrier(raw), simple: null };
  const text = (t) => t.kind === "word" ? dequote(t.text) : t.text;
  const argv0 = baseName(text(words2[0]));
  const args = words2.slice(1).map(text);
  const cmd = { argv0, args, redirectsToFile: toFile || writesFile(argv0, args), endsInBoundedSink: false, raw };
  return { cmds: [cmd], simple: cmd };
}
function element(p) {
  const t = at(p);
  if (t === void 0) return EMPTY4();
  if (t.kind === "op") {
    if (t.text !== SUBSHELL_OPEN) return EMPTY4();
    return compound(p, () => {
      p.i++;
      const body = list(p, NO_STOP);
      if (isOp(at(p), SUBSHELL_CLOSE)) p.i++;
      return body;
    });
  }
  if (t.kind === "unhandled" && (t.text.startsWith(COND_PREFIX) || t.text.startsWith(ARITH_PREFIX))) {
    p.i++;
    trailingRedirects(p);
    return { cmds: carrier(t.text), simple: null };
  }
  if (t.kind === "word") {
    switch (t.text) {
      case KW.group:
        return compound(p, () => {
          p.i++;
          const body = list(p, [KW.groupEnd]);
          if (isWord(at(p), KW.groupEnd)) p.i++;
          return body;
        });
      case KW.if:
        return compound(p, () => ifBody(p));
      case KW.while:
      case KW.until:
        return compound(p, () => loopBody(p));
      case KW.for:
        return compound(p, () => forBody(p));
      case KW.case:
        return compound(p, () => caseBody(p));
      case KW.coproc:
        p.err = "coproc";
        return EMPTY4();
      case KW.select:
        p.err = "select";
        return EMPTY4();
      case KW.function: {
        p.i++;
        const nameTok = at(p);
        let name = "";
        if (nameTok?.kind === "word") {
          name = dequote(nameTok.text);
          p.i++;
        }
        if (hasFuncParens(p, p.i)) p.i += FUNC_PARENS.length;
        return functionBody(p, name);
      }
      default:
        if (hasFuncParens(p, p.i + 1)) {
          p.i += FUNC_PARENS.length + 1;
          return functionBody(p, dequote(t.text));
        }
    }
  }
  return simple(p);
}
function pipeline(p) {
  if (isWord(at(p), NOT)) p.i++;
  const all = [];
  let last = EMPTY4();
  while (p.err === null) {
    last = element(p);
    append(all, last.cmds);
    const t = at(p);
    if (t !== void 0 && t.kind === "op" && PIPES.includes(t.text)) {
      for (const c of last.cmds) c.pipesOut = true;
      p.i++;
      continue;
    }
    break;
  }
  if (last.simple !== null && isBoundedSink(last.simple)) for (const c of all) c.endsInBoundedSink = true;
  return all;
}
function list(p, stop) {
  const out = [];
  while (p.i < p.toks.length && p.err === null) {
    const t = p.toks[p.i];
    if (p.bodies.has(p.i)) {
      p.i++;
      continue;
    }
    if (t.kind === "op") {
      if (t.text === SUBSHELL_CLOSE || t.text === CASE_BREAK) return out;
      if (t.text !== SUBSHELL_OPEN) {
        p.i++;
        continue;
      }
    }
    if (t.kind === "word" && stop.includes(t.text)) return out;
    const before = p.i;
    append(out, pipeline(p));
    if (p.i === before && p.err === null) p.i++;
  }
  return out;
}
function parseShell(cmd) {
  const s = scan(cmd);
  if (s.end === "unterminated-quote") return { ok: false, construct: "unterminated-quote" };
  if (s.end === "unterminated-heredoc") return { ok: false, construct: "unterminated-heredoc" };
  if (s.end === "too-deep") return { ok: false, construct: "nesting-too-deep" };
  const p = { toks: s.tokens, src: cmd, bodies: new Set(s.heredocBodies), i: 0, depth: 0, err: null };
  const commands = [];
  while (p.i < p.toks.length && p.err === null) {
    append(commands, list(p, NO_STOP));
    if (p.i < p.toks.length) p.i++;
  }
  if (p.err !== null) return { ok: false, construct: p.err };
  return { ok: true, commands };
}

// src/core/policy/powershell.ts
import { resolve } from "node:path";
var SQ = "'";
var DQ = '"';
var TICK = "`";
var SPACES = " 	\r";
var OPENERS = "([{";
var CLOSERS = ")]}";
var GLUE_END = " 	\r\n|;>";
var FD_STAR = "*";
var STDOUT_FD = "1";
var METHOD_MARK = "::";
var PAIR = METHOD_MARK.length;
var MIN_STATIC_CALL = PAIR;
function quoteEnd(text, at2) {
  const q = text.charAt(at2);
  for (let j = at2 + 1; j < text.length; j++) {
    const c = text.charAt(j);
    if (q === DQ && c === TICK) {
      j++;
      continue;
    }
    if (c !== q) continue;
    if (text.charAt(j + 1) === q) {
      j++;
      continue;
    }
    return j;
  }
  return -1;
}
function unquote(body, q) {
  let out = "";
  for (let j = 0; j < body.length; j++) {
    const c = body.charAt(j);
    if (q === DQ && c === TICK && j + 1 < body.length) {
      out += body.charAt(++j);
      continue;
    }
    if (c === q && body.charAt(j + 1) === q) j++;
    out += c;
  }
  return out;
}
function closeOf(text, at2) {
  let depth = 0;
  for (let j = at2; j < text.length; j++) {
    const c = text.charAt(j);
    if (c === SQ || c === DQ) {
      const e = quoteEnd(text, j);
      if (e < 0) return -1;
      j = e;
      continue;
    }
    if (c === TICK) {
      j++;
      continue;
    }
    if (OPENERS.includes(c)) depth++;
    else if (CLOSERS.includes(c) && --depth === 0) return j;
  }
  return -1;
}
function glueEnd(text, from) {
  let depth = 0;
  for (let j = from; j < text.length; j++) {
    const c = text.charAt(j);
    if (c === SQ || c === DQ) {
      const e = quoteEnd(text, j);
      if (e < 0) return text.length;
      j = e;
      continue;
    }
    if (OPENERS.includes(c)) depth++;
    else if (CLOSERS.includes(c)) depth--;
    else if (depth <= 0 && GLUE_END.includes(c)) return j;
  }
  return text.length;
}
function splitArgs(inner) {
  const parts2 = [];
  let depth = 0;
  let from = 0;
  for (let j = 0; j < inner.length; j++) {
    const c = inner.charAt(j);
    if (c === SQ || c === DQ) {
      const e = quoteEnd(inner, j);
      if (e < 0) break;
      j = e;
      continue;
    }
    if (OPENERS.includes(c)) depth++;
    else if (CLOSERS.includes(c)) depth--;
    else if (c === "," && depth === 0) {
      parts2.push(inner.slice(from, j));
      from = j + 1;
    }
  }
  parts2.push(inner.slice(from));
  return parts2;
}
var isFd = (w) => w !== "" && (w === FD_STAR || [...w].every((ch) => ch >= "0" && ch <= "9"));
var fresh = () => ({ words: [], toFile: false, chained: false });
function psParse(text) {
  const statements = [];
  let stages = [];
  let stage = fresh();
  let word = "";
  let has2 = false;
  let bare = true;
  let target = null;
  const n = text.length;
  const endWord = () => {
    if (!has2) return;
    if (target !== null) {
      if (target === "file") stage.toFile = true;
      target = null;
    } else stage.words.push(word);
    word = "";
    has2 = false;
    bare = true;
  };
  const endStage = () => {
    endWord();
    if (stage.words.length > 0 || stage.toFile) stages.push(stage);
    stage = fresh();
  };
  const endStatement = () => {
    endStage();
    if (stages.length > 0) statements.push(stages);
    stages = [];
  };
  const grow = (s, quoted) => {
    word += s;
    has2 = true;
    if (quoted) bare = false;
  };
  let i = 0;
  while (i < n) {
    const c = text.charAt(i);
    const next = text.charAt(i + 1);
    if (c === SQ || c === DQ) {
      const e = quoteEnd(text, i);
      grow(unquote(text.slice(i + 1, e < 0 ? n : e), c), true);
      i = e < 0 ? n : e + 1;
    } else if (c === TICK) {
      if (next !== "\n" && next !== "") grow(next, false);
      i += PAIR;
    } else if (c === "\n") {
      endStatement();
      i++;
    } else if (SPACES.includes(c)) {
      endWord();
      i++;
    } else if (c === ";") {
      endStatement();
      i++;
    } else if (c === "|") {
      if (next === "|") {
        endStatement();
        i += PAIR;
      } else {
        endStage();
        i++;
      }
    } else if (c === "&") {
      if (next === "&") {
        endStatement();
        i += PAIR;
      } else {
        if (has2 || stage.words.length > 0) grow(c, false);
        i++;
      }
    } else if (c === "#" && !has2) {
      while (i < n && text.charAt(i) !== "\n") i++;
    } else if (c === ">") {
      let fd = STDOUT_FD;
      if (has2 && bare && isFd(word)) {
        fd = word;
        word = "";
        has2 = false;
      } else if (has2) endWord();
      let j = i + 1;
      if (text.charAt(j) === ">") j++;
      if (text.charAt(j) === "&") {
        j++;
        while (j < n && !GLUE_END.includes(text.charAt(j))) j++;
      } else target = fd === STDOUT_FD || fd === FD_STAR ? "file" : "skip";
      i = j;
    } else if (c === "(" && has2 && bare && word.includes(METHOD_MARK)) {
      const e = closeOf(text, i);
      const inner = text.slice(i + 1, e < 0 ? n : e);
      endWord();
      for (const a of inner.trim() === "" ? [] : splitArgs(inner)) {
        const first = psParse(a)[0]?.[0]?.words[0];
        stage.words.push(first ?? a.trim());
      }
      i = e < 0 ? n : e + 1;
      if (i < n && !GLUE_END.includes(text.charAt(i))) {
        stage.chained = true;
        i = glueEnd(text, i);
      }
    } else if (c === "[" && !has2 && text.startsWith(METHOD_MARK, closeOf(text, i) + 1) && closeOf(text, i) >= 0) {
      const e = closeOf(text, i);
      grow(text.slice(i, e + 1), false);
      i = e + 1;
    } else if (OPENERS.includes(c) && (c !== "[" || !has2) || (c === "$" || c === "@") && OPENERS.includes(next) && next !== "[") {
      const open = c === "$" || c === "@" ? i + 1 : i;
      const e = closeOf(text, open);
      grow(text.slice(i, e < 0 ? n : e + 1), true);
      i = e < 0 ? n : e + 1;
    } else {
      grow(c, false);
      i++;
    }
  }
  endStatement();
  return statements;
}
var READ_COMMANDS = ["get-content", "gc", "cat", "type"];
var FILE_CLASSES = ["[io.file]::", "[system.io.file]::"];
var FILE_READS = ["readalltext", "readalllines", "readallbytes", "readlines"];
var PATH_PARAMS = ["path", "literalpath"];
var BOUND_PARAMS = ["totalcount", "head", "first", "tail", "last"];
var VALUE_PARAMS = [...PATH_PARAMS, ...BOUND_PARAMS, "encoding", "readcount", "delimiter", "filter", "include", "exclude", "stream", "credential"];
var SWITCH_PARAMS = ["raw", "wait", "force", "asbytestream"];
var ALL_PARAMS = [...VALUE_PARAMS, ...SWITCH_PARAMS];
var PASS_THROUGH = ["out-string", "write-output", "echo", "write", "out-host", "write-host", "out-default", "tee-object"];
var CD_COMMANDS = ["cd", "chdir", "sl", "set-location", "pushd", "push-location"];
var POWERSHELLS = ["powershell", "powershell.exe", "pwsh", "pwsh.exe"];
var CMDS = ["cmd", "cmd.exe"];
var CMD_RUN_FLAGS = ["/c", "/k", "/r"];
var COMMAND_PARAM = "command";
var DASH = "-";
function cmdName(word) {
  const k = Math.max(word.lastIndexOf("\\"), word.lastIndexOf("/"));
  return (k >= 0 && k < word.length - 1 ? word.slice(k + 1) : word).toLowerCase();
}
function param(word, names) {
  const body = word.slice(DASH.length);
  const colon = body.indexOf(":");
  const name = (colon < 0 ? body : body.slice(0, colon)).toLowerCase();
  const inline = colon < 0 ? void 0 : body.slice(colon + 1);
  if (name === "") return { full: void 0, inline };
  if (names.includes(name)) return { full: name, inline };
  const hits = names.filter((p) => p.startsWith(name));
  return { full: hits.length === 1 ? hits[0] : void 0, inline };
}
function psDump(words2) {
  if (words2.length === 0) return null;
  const name = cmdName(words2[0]);
  if (!READ_COMMANDS.includes(name)) {
    const lower = words2[0].toLowerCase();
    const cls = FILE_CLASSES.find((c) => lower.startsWith(c));
    if (cls === void 0 || !FILE_READS.includes(lower.slice(cls.length)) || words2.length < MIN_STATIC_CALL) return null;
    return { file: words2[1], bounded: false };
  }
  const files = [];
  let bounded = false;
  for (let k = 1; k < words2.length; k++) {
    const a = words2[k];
    if (!a.startsWith(DASH) || a.length === DASH.length) {
      files.push(a);
      continue;
    }
    const p = param(a, ALL_PARAMS);
    if (p.full === void 0 || !VALUE_PARAMS.includes(p.full)) continue;
    const value = p.inline ?? words2[++k];
    if (value === void 0) return null;
    if (PATH_PARAMS.includes(p.full)) files.push(value);
    if (BOUND_PARAMS.includes(p.full)) bounded = true;
  }
  return files.length === 1 ? { file: files[0], bounded } : null;
}
function nestedScript(name, words2) {
  if (POWERSHELLS.includes(name)) {
    for (let k = 1; k < words2.length; k++) {
      const w = words2[k];
      if (!w.startsWith(DASH) || w.length === DASH.length) continue;
      const p = param(w, [COMMAND_PARAM]);
      if (p.full === void 0) continue;
      return [...p.inline === void 0 ? [] : [p.inline], ...words2.slice(k + 1)].join(" ");
    }
    return null;
  }
  if (CMDS.includes(name)) {
    for (let k = 1; k < words2.length; k++) {
      if (CMD_RUN_FLAGS.includes(words2[k].toLowerCase())) return words2.slice(k + 1).join(" ");
    }
  }
  return null;
}
function cdTarget(words2) {
  for (let k = 1; k < words2.length; k++) {
    const w = words2[k];
    if (w.toLowerCase() === "/d") continue;
    if (!w.startsWith(DASH) || w.length === DASH.length) return w;
    const p = param(w, PATH_PARAMS);
    if (p.full !== void 0) return p.inline ?? words2[k + 1] ?? null;
  }
  return null;
}
function walk(script, cwd, depth, found) {
  let dir = cwd;
  for (const stages of psParse(script)) {
    const head2 = stages[0];
    if (head2.words.length === 0) continue;
    const name = cmdName(head2.words[0]);
    if (stages.length === 1 && CD_COMMANDS.includes(name)) {
      const t = cdTarget(head2.words);
      if (t !== null) dir = resolve(dir, t);
      continue;
    }
    const inner = depth < MAX_NEST_DEPTH ? nestedScript(name, head2.words) : null;
    if (inner !== null) {
      walk(inner, dir, depth + 1, found);
      continue;
    }
    if (head2.toFile || head2.chained) continue;
    const d = psDump(head2.words);
    if (d === null || d.bounded) continue;
    let shown = true;
    for (let k = 1; k < stages.length; k++) {
      if (stages[k].toFile || !PASS_THROUGH.includes(cmdName(stages[k].words[0] ?? ""))) {
        shown = false;
        break;
      }
    }
    if (shown) found.push(resolve(dir, d.file));
  }
}
function psDumpFiles(script, cwd) {
  const found = [];
  walk(script, cwd, 0, found);
  return found;
}

// src/core/policy/subagent.ts
import { join as join2 } from "node:path";

// src/core/ops/host-text.ts
var BOM_CODE = 65279;
var CRLF2 = "\r\n";
var LF = "\n";
function hostText(raw) {
  const bare = raw.length > 0 && raw.charCodeAt(0) === BOM_CODE ? raw.slice(1) : raw;
  return bare.indexOf(CRLF2) < 0 ? bare : bare.split(CRLF2).join(LF);
}

// src/core/project/config-dir.ts
import { basename, dirname, isAbsolute, join, posix, resolve as resolve2, win32 } from "node:path";
var { existsSync: existsSync2, mkdirSync: mkdirSync2, readFileSync, readdirSync, realpathSync } = process.getBuiltinModule("node:fs");
function homeDirOf(env, platform = process.platform) {
  const set = (v) => v !== void 0 && v !== "";
  if (platform === "win32") {
    if (set(env.USERPROFILE)) return env.USERPROFILE;
    if (set(env.HOMEDRIVE) && set(env.HOMEPATH)) return env.HOMEDRIVE + env.HOMEPATH;
    return set(env.HOME) ? env.HOME : null;
  }
  if (set(env.HOME)) return env.HOME;
  return set(env.USERPROFILE) ? env.USERPROFILE : null;
}
function codexDirOf(env, home) {
  const dir = env[CODEX_HOME_ENV];
  return dir !== void 0 && dir !== "" ? dir : join(home, ...AGENT_HOME_DIR.codex);
}
function copilotDirOf(env, home) {
  const dir = env[COPILOT_HOME_ENV];
  return dir !== void 0 && dir !== "" ? dir : join(home, ...AGENT_HOME_DIR["copilot-cli"]);
}
function geminiDirOf(env, home) {
  const dir = env[GEMINI_CLI_HOME_ENV];
  return join(dir !== void 0 && dir !== "" ? dir : home, ...AGENT_HOME_DIR.gemini);
}
function kiroDirOf(env, home, platform = process.platform) {
  const p = platform === "win32" ? win32 : posix;
  const fallback = p.join(home, ...AGENT_HOME_DIR.kiro);
  const dir = env[KIRO_HOME_ENV]?.trim();
  if (dir === void 0 || dir === "" || !p.isAbsolute(dir)) return fallback;
  if (platform === "win32" && p.parse(dir).root.length < 2) return fallback;
  const abs = p.resolve(dir);
  const real2 = platform === process.platform ? realOrSelf : (x) => x;
  const target = real2(abs);
  if (p.parse(target).root === target) return fallback;
  const up = p.relative(target, real2(p.resolve(home)));
  if (!p.isAbsolute(up) && up.split(p.sep)[0] !== "..") return fallback;
  return abs;
}
function realOrSelf(path4) {
  const tail = [];
  for (let at2 = path4; ; ) {
    try {
      return join(realpathSync.native(at2), ...tail.reverse());
    } catch {
      const up = dirname(at2);
      if (up === at2) return path4;
      tail.push(basename(at2));
      at2 = up;
    }
  }
}
function claudeDirOf(env, home) {
  const dir = env[CLAUDE_CONFIG_DIR_ENV];
  return dir !== void 0 && dir !== "" ? dir : join(home, ...AGENT_HOME_DIR["claude-code"]);
}
function opencodeDirOf(env, home) {
  const own2 = env[OPENCODE_CONFIG_DIR_ENV];
  if (own2 !== void 0 && own2 !== "") return own2;
  const xdg = env[XDG_CONFIG_HOME_ENV];
  if (xdg !== void 0 && xdg !== "") return join(xdg, AGENT_HOME_DIR.opencode[AGENT_HOME_DIR.opencode.length - 1]);
  return join(home, ...AGENT_HOME_DIR.opencode);
}
function piAgentDirOf(env, home) {
  const dir = env[PI_AGENT_DIR_ENV];
  return dir !== void 0 && dir !== "" ? dir : join(home, ...AGENT_HOME_DIR.pi, PI_AGENT_DIR);
}
function vscodeUserDirOf(env, home, platform = process.platform) {
  const set = (v) => v !== void 0 && v !== "";
  const p = platform === "win32" ? win32 : posix;
  if (platform === "win32") return p.join(set(env[APPDATA_ENV]) ? env[APPDATA_ENV] : p.join(home, "AppData", "Roaming"), ...VSCODE_USER_DIR_SEGMENTS);
  if (platform === "darwin") return p.join(home, "Library", "Application Support", ...VSCODE_USER_DIR_SEGMENTS);
  return p.join(set(env[XDG_CONFIG_HOME_ENV]) ? env[XDG_CONFIG_HOME_ENV] : p.join(home, ".config"), ...VSCODE_USER_DIR_SEGMENTS);
}
function requireHomeDir(env, platform = process.platform) {
  const home = homeDirOf(env, platform);
  if (home !== null) return home;
  throw new CtxError("NO_HOME", { name: platform === "win32" ? "USERPROFILE" : "HOME" });
}
var HOME_MARK = "~";
function dataRootOf(env, home) {
  const dir = env[DATA_DIR_ENV];
  if (dir === void 0 || dir === "") return join(home, DATA_ROOT.slice(1));
  if (isAbsolute(dir)) return resolve2(dir);
  const base = home !== "" ? home : homeDirOf(env);
  if (base === null) return resolve2(dir);
  const rest = dir === HOME_MARK ? "" : dir.startsWith(HOME_MARK + "/") || dir.startsWith(HOME_MARK + "\\") ? dir.slice(HOME_MARK.length + 1) : dir;
  return resolve2(base, rest);
}
function resolveConfigDir(env) {
  const set = env[DATA_DIR_ENV];
  const dir = dataRootOf(env, set !== void 0 && set !== "" ? "" : requireHomeDir(env));
  mkdirSync2(dir, { recursive: true });
  return realpathSync.native(dir);
}

// src/core/policy/subagent.ts
var { readFileSync: readFileSync2, readdirSync: readdirSync2 } = process.getBuiltinModule("node:fs");
var CC_READ_ONLY_DENY = Object.freeze(["Agent", "Artifact", "ArtifactComments", "ArtifactData", "ArtifactCheck", "ExitPlanMode", "Edit", "Write", "NotebookEdit"]);
var CLAUDE_CODE_BUILT_INS = Object.freeze({
  "general-purpose": { tools: null, disallowed: [] },
  fork: { tools: null, disallowed: [] },
  claude: { tools: null, disallowed: [] },
  Explore: { tools: null, disallowed: [...CC_READ_ONLY_DENY] },
  Plan: { tools: null, disallowed: [...CC_READ_ONLY_DENY] },
  "claude-code-guide": { tools: ["Glob", "Grep", "Read", "WebFetch", "WebSearch"], disallowed: [] },
  "statusline-setup": { tools: ["Read", "Edit"], disallowed: [] },
  "web-fetch": { tools: ["WebFetch"], disallowed: [] }
});
function isSubagentCall(ev) {
  return ev.agentId !== void 0 && ev.agentId !== "";
}
function isScriptCall(ev) {
  if (ev.tool?.parentCallId !== void 0) return true;
  const id = ev.tool?.callId;
  return id !== void 0 && SCRIPT_CALL_ID_PREFIXES.some((p) => id.startsWith(p));
}

// src/core/policy/unwrap.ts
var NONE = "";
var WRAPPERS = Object.freeze({
  sudo: { valueShorts: "ugpChDrtUTR", valueLongs: ["--user", "--group", "--prompt", "--chdir", "--host"], assignments: true, duration: false, refuseShorts: NONE, subcommands: [] },
  env: { valueShorts: "uCS", valueLongs: ["--unset", "--chdir", "--split-string"], assignments: true, duration: false, refuseShorts: NONE, subcommands: [] },
  time: { valueShorts: "fo", valueLongs: ["--format", "--output"], assignments: false, duration: false, refuseShorts: NONE, subcommands: [] },
  nice: { valueShorts: "n", valueLongs: ["--adjustment"], assignments: false, duration: false, refuseShorts: NONE, subcommands: [] },
  timeout: { valueShorts: "sk", valueLongs: ["--signal", "--kill-after"], assignments: false, duration: true, refuseShorts: NONE, subcommands: [] },
  command: { valueShorts: NONE, valueLongs: [], assignments: false, duration: false, refuseShorts: "vV", subcommands: [] },
  xargs: { valueShorts: "aEdILnPs", valueLongs: ["--arg-file", "--delimiter", "--max-args", "--max-procs", "--max-chars"], assignments: false, duration: false, refuseShorts: NONE, subcommands: [] },
  // #1388: rtk (rtk-ai/rtk) runs the inner command as-is under `proxy` / `bypass`; its other subcommands are rtk's own.
  rtk: { valueShorts: NONE, valueLongs: [], assignments: false, duration: false, refuseShorts: NONE, subcommands: ["proxy", "bypass"] },
  // D-SEC-WRAP-1: the other wrappers the Claude Code permission rules strip.
  nohup: { valueShorts: NONE, valueLongs: [], assignments: false, duration: false, refuseShorts: NONE, subcommands: [] },
  stdbuf: { valueShorts: "ioe", valueLongs: ["--input", "--output", "--error"], assignments: false, duration: false, refuseShorts: NONE, subcommands: [] },
  builtin: { valueShorts: NONE, valueLongs: [], assignments: false, duration: false, refuseShorts: NONE, subcommands: [] },
  noglob: { valueShorts: NONE, valueLongs: [], assignments: false, duration: false, refuseShorts: NONE, subcommands: [] },
  // D-SEC-SHELL-1 (M2): `exec [-cl] [-a name] cmd` runs cmd in place of the shell.
  exec: { valueShorts: "a", valueLongs: [], assignments: false, duration: false, refuseShorts: NONE, subcommands: [] }
});
var EVAL = "eval";
var SOURCE_WORDS = ["source", "."];
var STDIN_NAMES = ["node", "bun", "deno", "ruby", "perl", "php", "pwsh", "powershell"];
var PYTHON_PREFIX = "python";
var STDIN_OPERANDS = ["-", "/dev/stdin", "/dev/fd/0", "/proc/self/fd/0"];
var STDIN_SCRIPT_FLAG = "s";
var FIND = "find";
var FIND_EXEC = ["-exec", "-execdir", "-ok", "-okdir"];
var FIND_EXEC_END = [";", "+"];
var GIT = "git";
var GIT_CONFIG_FLAG = "-c";
var GIT_ALIAS_PREFIX = "alias.";
var GIT_SHELL_MARK = "!";
var GIT_COMMAND_KEYS = ["core.sshcommand", "core.pager", "core.editor", "core.fsmonitor", "diff.external", "sequence.editor", "gpg.program", "pager.log", "pager.diff", "pager.show"];
var GIT_BANG_KEYS = ["credential.helper"];
var KIND_SHELL = "shell";
var KIND_RUNNER = "runner";
var KIND_SOURCE = "source";
var KIND_EVAL = "eval";
var KIND_FIND = "find";
var KIND_GIT = "git";
var NAME_KIND = new Map([
  ...SHELL_FAMILY.map((n) => [n, KIND_SHELL]),
  // D-CDX-CAT-1: Codex runs the cmd as zsh -lc on macOS. D-SEC-SHELL-1: every shell of the -c family.
  ...STDIN_NAMES.map((n) => [n, KIND_RUNNER]),
  ...SOURCE_WORDS.map((n) => [n, KIND_SOURCE]),
  [EVAL, KIND_EVAL],
  [FIND, KIND_FIND],
  [GIT, KIND_GIT]
]);
function kindOf(name) {
  return NAME_KIND.get(name) ?? (name.startsWith(PYTHON_PREFIX) ? KIND_RUNNER : void 0);
}
var SCRIPT_FLAG = "c";
var SHELL_LABEL_SUFFIX = " -c";
var SHELL_VALUE_OPTS = ["-o", "+o", "-O", "+O"];
var OPT2 = "-";
var PLUS_OPT = "+";
var LONG_OPT2 = "--";
var DURATION_SUFFIXES = "smhd";
var DECIMAL = ".";
var isDigit3 = (c) => c !== "" && c >= "0" && c <= "9";
function isDuration(s) {
  if (s === "" || !isDigit3(s.charAt(0))) return false;
  for (let k = 0; k < s.length; k++) {
    const c = s.charAt(k);
    if (isDigit3(c) || c === DECIMAL) continue;
    return k === s.length - 1 && DURATION_SUFFIXES.includes(c);
  }
  return true;
}
function peel(w, args) {
  let k = 0;
  if (w.subcommands.length > 0) {
    if (args.length === 0 || !w.subcommands.includes(args[0])) return null;
    k = 1;
  }
  while (k < args.length) {
    const a = args[k];
    if (a === LONG_OPT2) {
      k++;
      break;
    }
    if (w.assignments && isAssignment(a)) {
      k++;
      continue;
    }
    if (a.startsWith(LONG_OPT2)) {
      k++;
      if (w.valueLongs.includes(a)) k++;
      continue;
    }
    if (a.startsWith(OPT2) && a.length > OPT2.length) {
      k++;
      for (const c of w.refuseShorts) if (a.includes(c)) return null;
      for (let j = OPT2.length; j < a.length; j++) {
        if (!w.valueShorts.includes(a.charAt(j))) continue;
        if (j === a.length - 1) k++;
        break;
      }
      continue;
    }
    break;
  }
  if (w.duration) {
    if (k >= args.length || !isDuration(args[k])) return null;
    k++;
  }
  return k < args.length ? args.slice(k) : null;
}
function shellScript(args) {
  let script = false;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a.startsWith(LONG_OPT2)) continue;
    if (a.startsWith(OPT2) || a.startsWith(PLUS_OPT)) {
      if (a.includes(SCRIPT_FLAG)) script = true;
      if (SHELL_VALUE_OPTS.includes(a)) k++;
      continue;
    }
    return script ? a : null;
  }
  return null;
}
function readsStdin(args, shell) {
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === LONG_OPT2) return k + 1 >= args.length || STDIN_OPERANDS.includes(args[k + 1]);
    if (STDIN_OPERANDS.includes(a)) return true;
    if (a.startsWith(LONG_OPT2)) continue;
    if (a.startsWith(OPT2) || a.startsWith(PLUS_OPT)) {
      if (shell && a.startsWith(OPT2) && a.slice(OPT2.length).includes(STDIN_SCRIPT_FLAG)) return true;
      if (SHELL_VALUE_OPTS.includes(a)) k++;
      continue;
    }
    return false;
  }
  return true;
}
function findExecs(args, from) {
  const out = [];
  for (let k = 0; k < args.length; k++) {
    if (!FIND_EXEC.includes(args[k])) continue;
    const words2 = [];
    let j = k + 1;
    while (j < args.length && !FIND_EXEC_END.includes(args[j])) words2.push(args[j++]);
    k = j;
    if (words2.length === 0) continue;
    out.push(inherit({ argv0: baseName(words2[0]), args: words2.slice(1), redirectsToFile: false, endsInBoundedSink: from.endsInBoundedSink, raw: words2.join(" ") }, from));
  }
  return out;
}
function gitScripts(args) {
  const out = [];
  for (let k = 0; k + 1 < args.length; k++) {
    if (args[k] !== GIT_CONFIG_FLAG) continue;
    const kv = args[k + 1];
    const eq = kv.indexOf("=");
    if (eq <= 0) continue;
    const key = kv.slice(0, eq).toLowerCase();
    const value = kv.slice(eq + 1);
    if ((key.startsWith(GIT_ALIAS_PREFIX) || GIT_BANG_KEYS.includes(key)) && value.startsWith(GIT_SHELL_MARK)) out.push(value.slice(GIT_SHELL_MARK.length));
    else if (GIT_COMMAND_KEYS.includes(key) && value !== "") out.push(value);
  }
  return out;
}
function inherit(inner, from) {
  const c = { ...inner };
  if (c.insideConstruct === void 0 && from.insideConstruct !== void 0) c.insideConstruct = from.insideConstruct;
  return c;
}
function expand(c, outer, depth, out) {
  const by = [...outer];
  let argv0 = c.argv0;
  let args = c.args;
  let toFile = c.redirectsToFile;
  let levels;
  let stdin = false;
  let name;
  let kind;
  for (; ; ) {
    name = argv0.toLowerCase();
    kind = kindOf(name);
    if (kind === KIND_SHELL) {
      const script = shellScript(args);
      const r = script !== null && depth < MAX_NEST_DEPTH ? parseShell(script) : null;
      if (script === null && readsStdin(args, true)) stdin = true;
      if (r === null || !r.ok) break;
      for (const inner of r.commands) {
        const spliced = inherit(inner, c);
        spliced.redirectsToFile = inner.redirectsToFile || toFile;
        spliced.endsInBoundedSink = inner.endsInBoundedSink || c.endsInBoundedSink;
        expand(spliced, [...by, name + SHELL_LABEL_SUFFIX], depth + 1, out);
      }
      return;
    }
    if (kind === KIND_EVAL && args.length > 0 && depth < MAX_NEST_DEPTH) {
      const r = parseShell(args.join(" "));
      if (r.ok) {
        for (const inner of r.commands) expand(inherit(inner, c), [...by, EVAL], depth + 1, out);
        return;
      }
    }
    if (kind === KIND_RUNNER && readsStdin(args, false)) stdin = true;
    if (kind === KIND_SOURCE && args.length > 0 && STDIN_OPERANDS.includes(args[0])) stdin = true;
    const w = Object.hasOwn(WRAPPERS, name) ? WRAPPERS[name] : void 0;
    const rest = w === void 0 ? null : peel(w, args);
    if (rest === null) break;
    (levels ??= []).push([argv0, ...args].join(" "));
    by.push(name);
    argv0 = baseName(rest[0]);
    args = rest.slice(1);
    toFile = toFile || writesFile(argv0, args);
  }
  const cmd = { ...c, argv0, args, redirectsToFile: toFile, wrappedBy: by };
  if (levels !== void 0) cmd.wrapperLevels = levels;
  if (stdin) cmd.readsStdin = true;
  out.push(cmd);
  if (depth >= MAX_NEST_DEPTH) return;
  if (kind === KIND_FIND) for (const inner of findExecs(args, c)) expand(inner, [...by, FIND], depth + 1, out);
  if (kind === KIND_GIT) {
    for (const script of gitScripts(args)) {
      const r = parseShell(script);
      if (r.ok) for (const inner of r.commands) expand(inherit(inner, c), [...by, GIT], depth + 1, out);
    }
  }
  for (const s of substitutions(c.raw)) {
    const r = parseShell(s.body);
    if (!r.ok) continue;
    for (const inner of r.commands) expand(inherit(inner, c), [...outer, s.wrapper], depth + 1, out);
  }
}
function unwrap(commands) {
  const out = [];
  for (const c of commands) expand(c, [], 0, out);
  return out;
}

// src/core/policy/user-deny.ts
import { basename as basename2, dirname as dirname2, isAbsolute as isAbsolute2, join as join3, relative, resolve as resolve3, sep } from "node:path";
var { lstatSync, readdirSync: readdirSync3, readFileSync: readFileSync3, readlinkSync, realpathSync: realpathSync2, statSync: statSync2 } = process.getBuiltinModule("node:fs");
var CLAUDE_DIR = ".claude";
var LOCAL_SETTINGS = "settings.local.json";
var SETTINGS = "settings.json";
var BASH_TOOL = "Bash";
var READ_TOOL = "Read";
var POWERSHELL_TOOL2 = "PowerShell";
var PREFIX_RULE = ":*";
var ABS_ANCHOR = "//";
var HOME_ANCHOR = "~/";
var PROJECT_ANCHOR = "./";
var PARENT = "..";
var WHITESPACE = " 	\n\r";
var BASH_SUBJECT = Object.freeze({ tool: BASH_TOOL });
function managedSettingsDir(platform = process.platform) {
  return platform === "darwin" || platform === "win32" ? MANAGED_SETTINGS_DIRS[platform] : MANAGED_SETTINGS_DIRS.linux;
}
var JSON_EXT = ".json";
var FLAG_ON = "1";
function managedFiles(env) {
  const dirs = [managedSettingsDir()];
  const extra = env[MANAGED_SETTINGS_DIR_ENV];
  if (extra !== void 0 && extra !== "" && !dirs.includes(extra)) dirs.push(extra);
  const out = [];
  for (const dir of dirs) {
    try {
      if (statSync2(dir, { throwIfNoEntry: false }) === void 0) continue;
    } catch {
      out.push({ file: dir, managed: true, bad: true });
      continue;
    }
    out.push({ file: join3(dir, MANAGED_SETTINGS_FILE), managed: true });
    const dropin = join3(dir, MANAGED_SETTINGS_DROPIN_DIR);
    let names;
    try {
      names = readdirSync3(dropin);
    } catch (err) {
      if (err.code !== "ENOENT" && err.code !== "ENOTDIR") out.push({ file: dropin, managed: true, bad: true });
      continue;
    }
    for (const n of names.filter((x) => x.endsWith(JSON_EXT)).sort()) out.push({ file: join3(dropin, n), managed: true });
  }
  return out;
}
function denyFiles(projectDirs, agent, env) {
  if (agent !== "claude-code") return [];
  const userDir = userRulesDir(env);
  const project = projectDirs.flatMap((d) => [join3(d, CLAUDE_DIR, LOCAL_SETTINGS), join3(d, CLAUDE_DIR, SETTINGS)]);
  const files = [...project, ...userDir === null ? [] : [join3(userDir, SETTINGS)]];
  return [...managedFiles(env), ...files.filter((f, i) => files.indexOf(f) === i).map((file) => ({ file, managed: false }))];
}
function ruleDirsOf(project) {
  const start = project.startDir;
  return start === void 0 || start === project.worktree ? [project.worktree] : [start, project.worktree];
}
function isObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function readOne(file) {
  let text;
  try {
    if (statSync2(file, { throwIfNoEntry: false }) === void 0) return { kind: "absent" };
    text = hostText(readFileSync3(file, "utf8"));
  } catch (err) {
    return err.code === "ENOENT" ? { kind: "absent" } : { kind: "bad" };
  }
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    return { kind: "bad" };
  }
  if (!isObject(doc)) return { kind: "bad" };
  const perms = doc.permissions;
  if (perms === void 0) return { kind: "ok", deny: [], ask: [] };
  if (!isObject(perms)) return { kind: "bad" };
  const deny2 = ruleList(perms.deny);
  const ask = ruleList(perms.ask);
  return deny2 === null || ask === null ? { kind: "bad" } : { kind: "ok", deny: deny2, ask };
}
function ruleList(v) {
  if (v === void 0) return [];
  return Array.isArray(v) && v.every((p) => typeof p === "string") ? v : null;
}
function readUserRules(projectDir, agent, env = process.env) {
  const all = readAll(typeof projectDir === "string" ? [projectDir] : projectDir, agent, env);
  if (all.managedBad) return { deny: all.deny, ask: all.ask, closed: true };
  if (all.bad.length > 0 && (!all.read || env[REQUIRE_SECURITY_ENV] === FLAG_ON)) return null;
  return { deny: all.deny, ask: all.ask };
}
function readAll(projectDirs, agent, env) {
  const deny2 = [];
  const ask = [];
  const bad = [];
  let read2 = false;
  let managedBad = false;
  for (const f of denyFiles(projectDirs, agent, env)) {
    const r = f.bad === true ? { kind: "bad" } : readOne(f.file);
    if (r.kind === "bad") {
      bad.push(f.file);
      if (f.managed) managedBad = true;
    }
    if (r.kind === "ok") {
      read2 = true;
      deny2.push(...r.deny);
      ask.push(...r.ask);
    }
  }
  return { deny: deny2, ask, bad, read: read2, managedBad };
}
var CLASS_OPEN = "[";
var CLASS_CLOSE = "]";
var CLASS_NOT = "!^";
var CLASS_RANGE = "-";
var RANGE_SPAN = "-z".length;
function classAt(glob, i) {
  let j = i + CLASS_OPEN.length;
  const neg = j < glob.length && CLASS_NOT.includes(glob[j]);
  if (neg) j++;
  const from = j;
  if (glob[j] === CLASS_CLOSE) j++;
  while (j < glob.length && glob[j] !== CLASS_CLOSE) j++;
  if (j >= glob.length) return null;
  return { tok: { t: "class", neg, set: glob.slice(from, j) }, end: j + CLASS_CLOSE.length };
}
function inClass(set, ch) {
  for (let k = 0; k < set.length; k++) {
    if (k + RANGE_SPAN < set.length && set[k + 1] === CLASS_RANGE) {
      if (ch >= set[k] && ch <= set[k + RANGE_SPAN]) return true;
      k += RANGE_SPAN;
    } else if (set[k] === ch) return true;
  }
  return false;
}
function tokenize(glob, path4) {
  const toks = [];
  let i = 0;
  while (i < glob.length) {
    const c = glob[i];
    if (c === "*" && path4 && glob[i + 1] === "*") {
      const dir = glob[i + "**".length] === "/";
      toks.push({ t: dir ? "globstarDir" : "globstar" });
      i += dir ? "**/".length : "**".length;
      continue;
    }
    if (c === CLASS_OPEN && path4) {
      const cls = classAt(glob, i);
      if (cls !== null) {
        toks.push(cls.tok);
        i = cls.end;
        continue;
      }
    }
    if (c === "*") {
      if (toks.length === 0 || toks[toks.length - 1].t !== "star") toks.push({ t: "star" });
    } else if (c === "?") toks.push({ t: "any1" });
    else toks.push({ t: "lit", c });
    i++;
  }
  return toks;
}
function matchStarts(toks, text, path4, ends) {
  const n = text.length;
  let next = ends;
  let cur = new Uint8Array(n + 1);
  for (let i = toks.length - 1; i >= 0; i--) {
    const tok = toks[i];
    if (next === ends) next = Uint8Array.from(ends);
    let acc = 0;
    for (let j = n; j >= 0; j--) {
      const has2 = j < n;
      const ch = has2 ? text[j] : "";
      switch (tok.t) {
        case "lit":
          cur[j] = has2 && ch === tok.c ? next[j + 1] : 0;
          break;
        case "any1":
          cur[j] = has2 && !(path4 && ch === "/") ? next[j + 1] : 0;
          break;
        case "class":
          cur[j] = has2 && ch !== "/" && inClass(tok.set, ch) !== tok.neg ? next[j + 1] : 0;
          break;
        case "star":
          cur[j] = next[j] || (has2 && !(path4 && ch === "/") ? cur[j + 1] : 0);
          break;
        case "globstar":
          cur[j] = next[j] || (has2 ? cur[j + 1] : 0);
          break;
        case "globstarDir":
          if (has2 && ch === "/" && next[j + 1]) acc = 1;
          cur[j] = next[j] || acc;
          break;
      }
    }
    const done = cur;
    cur = next;
    next = done;
  }
  return next;
}
function globMatch(glob, text, path4) {
  const toks = tokenize(glob, path4);
  const first = toks[0];
  if (first !== void 0 && first.t === "lit" && text[0] !== first.c) return false;
  const ends = new Uint8Array(text.length + 1);
  ends[text.length] = 1;
  return matchStarts(toks, text, path4, ends)[0] === 1;
}
var PATH_TOOLS = [READ_TOOL, "Edit", "Write"];
var BARE_COMMAND_GLOB = "*";
var BARE_PATH_GLOB = "**";
function isBareName(pattern) {
  if (pattern === "") return false;
  for (const ch of pattern) {
    if (!(ch >= "a" && ch <= "z" || ch >= "A" && ch <= "Z" || ch >= "0" && ch <= "9" || ch === "_")) return false;
  }
  return true;
}
var parsedRules = /* @__PURE__ */ new Map();
function parsePattern(pattern) {
  let p = parsedRules.get(pattern);
  if (p !== void 0) return p;
  if (parsedRules.size >= MAX_PARSED_RULES) parsedRules.clear();
  p = parseRule(pattern);
  parsedRules.set(pattern, p);
  return p;
}
function parseRule(pattern) {
  const open = pattern.indexOf("(");
  if (open < 0) return isBareName(pattern) ? { tool: pattern, glob: PATH_TOOLS.includes(pattern) ? BARE_PATH_GLOB : BARE_COMMAND_GLOB } : null;
  if (open < 1 || !pattern.endsWith(")")) return null;
  const glob = pattern.slice(open + 1, pattern.length - ")".length);
  return glob === "" ? null : { tool: pattern.slice(0, open), glob };
}
function commandStarts(glob, text) {
  const n = text.length;
  const ends = new Uint8Array(n + 1);
  ends[n] = 1;
  if (!glob.endsWith(PREFIX_RULE)) return matchStarts(tokenize(glob, false), text, false, ends);
  for (let k = 0; k < n; k++) if (WHITESPACE.includes(text[k])) ends[k] = 1;
  return matchStarts(tokenize(glob.slice(0, glob.length - PREFIX_RULE.length), false), text, false, ends);
}
function matchCommand(glob, text) {
  return literalsPresent(glob, text) && commandStarts(glob, text)[0] === 1;
}
function literalsPresent(glob, text) {
  const body = glob.endsWith(PREFIX_RULE) ? glob.slice(0, glob.length - PREFIX_RULE.length) : glob;
  let run = "";
  for (let i = 0; i <= body.length; i++) {
    const c = i < body.length ? body[i] : "*";
    if (c !== "*" && c !== "?") {
      run += c;
      continue;
    }
    if (run !== "" && !text.includes(run)) return false;
    run = "";
  }
  return true;
}
function denyPatternFromAny(text, patterns, from) {
  for (const pattern of patterns) {
    const p = parsePattern(pattern);
    if (p === null || p.tool !== BASH_TOOL) continue;
    const starts = commandStarts(p.glob, text);
    for (let j = 0; j <= text.length; j++) if (from[j] === 1 && starts[j] === 1) return pattern;
  }
  return null;
}
var CODE_WORD_PUNCT = "_-.$";
var ASCII_LAST = "\x7F";
var SPACE_OR_TAB = " 	";
function isCodeWord(ch) {
  return ch >= "a" && ch <= "z" || ch >= "A" && ch <= "Z" || ch >= "0" && ch <= "9" || ch > ASCII_LAST || CODE_WORD_PUNCT.includes(ch);
}
function codeEnds(text, prefix) {
  const n = text.length;
  const ends = new Uint8Array(n + 1);
  ends[n] = 1;
  for (let k = 0; k < n; k++) {
    const ch = text[k];
    if (!isCodeWord(ch) && (prefix || !SPACE_OR_TAB.includes(ch))) ends[k] = 1;
  }
  return ends;
}
function codeTextHit(text, patterns, tool = BASH_TOOL) {
  const fold = tool === POWERSHELL_TOOL2;
  const t = fold ? text.toLowerCase() : text;
  const hit = codeTextHitIn(t, patterns, tool, fold);
  if (hit !== null) return hit;
  const spaced = patterns.filter((pattern) => {
    const p = parsePattern(pattern);
    if (p === null || p.tool !== tool) return false;
    const g = fold ? p.glob.toLowerCase() : p.glob;
    const space = g.indexOf(" ");
    return space > 0 && t.includes(g.slice(0, space));
  });
  if (spaced.length === 0) return null;
  const joined = argvJoined(t);
  return joined === t ? null : codeTextHitIn(joined, spaced, tool, fold);
}
var QUOTES = "\"'`";
var ARGV_SEP = ",";
var LIST_OPEN = "[";
var CODE_SPACE = " 	\n\r";
function argvJoined(text) {
  let out = "";
  let from = 0;
  for (let c = text.indexOf(ARGV_SEP); c !== -1; c = text.indexOf(ARGV_SEP, c + 1)) {
    let q = c - 1;
    while (q >= from && CODE_SPACE.includes(text[q])) q--;
    if (q < from || !QUOTES.includes(text[q])) continue;
    let k = c + 1;
    while (k < text.length && CODE_SPACE.includes(text[k])) k++;
    if (text[k] === LIST_OPEN) {
      k++;
      while (k < text.length && CODE_SPACE.includes(text[k])) k++;
    }
    if (k >= text.length || !QUOTES.includes(text[k])) continue;
    out += text.slice(from, q) + " ";
    from = k + 1;
    c = k;
  }
  return from === 0 ? text : out + text.slice(from);
}
function codeTextHitIn(text, patterns, tool, fold) {
  let prefixEnds = null;
  let exactEnds = null;
  for (const pattern of patterns) {
    const p = parsePattern(pattern);
    if (p === null || p.tool !== tool) continue;
    const glob = fold ? p.glob.toLowerCase() : p.glob;
    if (!literalsPresent(glob, text)) continue;
    const prefix = glob.endsWith(PREFIX_RULE);
    const ends = prefix ? prefixEnds ??= codeEnds(text, true) : exactEnds ??= codeEnds(text, false);
    const body = prefix ? glob.slice(0, glob.length - PREFIX_RULE.length) : glob;
    const starts = matchStarts(tokenize(body, false), text, false, ends);
    for (let j = 0; j <= text.length; j++) {
      if (starts[j] === 1 && (j === 0 || !isCodeWord(text[j - 1]))) return pattern;
    }
  }
  return null;
}
var DRIVE_SEP = ":";
var DRIVE = "c:";
var DRIVE_SEGMENT = "/c";
var DIR_ALL = "/**";
var ANY_DIR = "**/";
function platformOf(s) {
  return s.platform ?? process.platform;
}
function foldsCase(platform) {
  return platform === "darwin" || platform === "win32";
}
function isLetter(ch) {
  return ch !== void 0 && (ch >= "a" && ch <= "z" || ch >= "A" && ch <= "Z");
}
function lowerDrive(p) {
  return isLetter(p[0]) && p[1] === DRIVE_SEP && p[DRIVE.length] === "/" ? p[0].toLowerCase() + p.slice(1) : p;
}
function normPath(p, platform) {
  const slashed = platform === "win32" || sep !== "/" ? p.split("\\").join("/") : p;
  const d = lowerDrive(slashed);
  return foldsCase(platform) ? d.toLowerCase() : d;
}
function basesOf(s) {
  const out = s.projectDirs !== void 0 ? [...s.projectDirs] : [];
  if (s.projectDir !== void 0 && !out.includes(s.projectDir)) out.push(s.projectDir);
  return out;
}
function relativeRuleHit(glob, target, bases) {
  const anchored = glob.startsWith(PROJECT_ANCHOR);
  let g = anchored ? glob.slice(PROJECT_ANCHOR.length) : glob;
  while (g.endsWith("/")) g = g.slice(0, g.length - 1);
  if (g === "") return false;
  const slash = g.indexOf("/");
  const floating = !anchored && (slash === -1 || g.endsWith(DIR_ALL) && slash === g.length - DIR_ALL.length);
  const full = floating && !g.startsWith(ANY_DIR) ? ANY_DIR + g : g;
  for (const base of bases) {
    const rel = relative(base, target);
    if (rel === "" || rel === PARENT || rel.startsWith(PARENT + sep) || rel.startsWith(PARENT + "/") || isAbsolute2(rel)) continue;
    let cand = toSlash(rel);
    for (; ; ) {
      if (globMatch(full, cand, true)) return true;
      const up = cand.lastIndexOf("/");
      if (up <= 0) break;
      cand = cand.slice(0, up);
    }
  }
  return false;
}
function toSlash(p) {
  return sep === "/" ? p : p.split(sep).join("/");
}
function userRulesDir(env) {
  const cfg = env[CLAUDE_CONFIG_DIR_ENV];
  if (cfg !== void 0 && cfg !== "") return cfg;
  const home = homeDirOf(env);
  return home === null ? null : claudeDirOf(env, home);
}
function matchPath(glob, absPath, subject) {
  const platform = platformOf(subject);
  const g0 = normPath(glob, platform);
  const target = normPath(absPath, platform);
  const bases = basesOf(subject).map((b) => normPath(b, platform));
  if (g0.startsWith(PROJECT_ANCHOR)) return relativeRuleHit(g0, target, bases);
  if (g0.startsWith(ABS_ANCHOR)) {
    let g = g0.slice(ABS_ANCHOR.length - "/".length);
    if (platform === "win32" && isLetter(g[1]) && (g[DRIVE_SEGMENT.length] === "/" || g.length === DRIVE_SEGMENT.length)) g = g[1].toLowerCase() + DRIVE_SEP + g.slice(DRIVE_SEGMENT.length);
    const driveless = isLetter(target[0]) && target[1] === DRIVE_SEP ? target.slice(DRIVE.length) : target;
    return globMatch(g, target, true) || globMatch(g, driveless, true);
  }
  if (g0.startsWith(HOME_ANCHOR)) {
    const home = homeDirOf(process.env);
    return home !== null && globMatch(normPath(home, platform) + g0.slice(HOME_ANCHOR.length - "/".length), target, true);
  }
  if (globMatch(g0, target, true)) return true;
  if (!g0.startsWith("/")) return !(isLetter(g0[0]) && g0[1] === DRIVE_SEP) && relativeRuleHit(g0, target, bases);
  const userDir = subject.userDir ?? userRulesDir(process.env);
  const roots = userDir === null ? bases : [...bases, normPath(userDir, platform)];
  return roots.some((r) => globMatch((r.endsWith("/") ? r.slice(0, r.length - 1) : r) + g0, target, true));
}
function resolvedForms(abs) {
  const real2 = realOrNearest(abs);
  if (real2 === abs) return [abs];
  const out = [abs];
  let cur = abs;
  for (let hop = 0; hop < MAX_LINK_HOPS; hop++) {
    let link;
    try {
      if (lstatSync(cur, { throwIfNoEntry: false })?.isSymbolicLink() !== true) break;
      link = readlinkSync(cur);
    } catch {
      break;
    }
    cur = resolve3(dirname2(cur), link);
    if (out.includes(cur)) break;
    out.push(cur);
  }
  if (real2 !== void 0 && !out.includes(real2)) out.push(real2);
  return out;
}
function realOrNearest(abs) {
  const rest = [];
  for (let dir = abs; ; ) {
    try {
      const r = realpathSync2.native(dir);
      return rest.length === 0 ? r : join3(r, ...rest);
    } catch {
      const up = dirname2(dir);
      if (up === dir) return void 0;
      rest.unshift(basename2(dir));
      dir = up;
    }
  }
}
var realDirs = /* @__PURE__ */ new Map();
function realDir(dir) {
  const hit = realDirs.get(dir);
  if (hit !== void 0) return hit;
  try {
    const r = realpathSync2.native(dir);
    realDirs.set(dir, r);
    return r;
  } catch {
    return void 0;
  }
}
function hasRuleFor(rules, tool) {
  return rules.some((r) => parsePattern(r)?.tool === tool);
}
function readRuleHit(abs, rules, subject) {
  if (!hasRuleFor(rules, READ_TOOL)) return null;
  const s = readSubject(subject);
  for (const p of resolvedForms(abs)) {
    const hit = matchesAnyDenyPattern(p, rules, s);
    if (hit !== null) return hit;
  }
  return null;
}
function readSubject(subject) {
  const bases = basesOf({ tool: READ_TOOL, ...subject });
  for (const b of [...bases]) {
    const r = realDir(b);
    if (r !== void 0 && !bases.includes(r)) bases.push(r);
  }
  return { ...subject, tool: READ_TOOL, projectDirs: bases };
}
function matchesAnyDenyPattern(text, patterns, subject = BASH_SUBJECT) {
  const read2 = subject.tool === READ_TOOL;
  const foldHead = !read2 && foldsCase(platformOf(subject));
  const t = foldHead ? lowerHead(text) : text;
  for (const pattern of patterns) {
    const p = parsePattern(pattern);
    if (p === null || p.tool !== subject.tool) continue;
    const hit = read2 ? matchPath(p.glob, text, subject) : matchCommand(foldHead ? p.lowHead ??= lowerHead(p.glob) : p.glob, t);
    if (hit) return pattern;
  }
  return null;
}
var WEBFETCH_TOOL = "WebFetch";
var DOMAIN_PREFIX = "domain:";
var SUBDOMAIN_MARK = "*.";
function webFetchRuleHit(url, patterns) {
  let host = null;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    host = null;
  }
  for (const pattern of patterns) {
    const p = parsePattern(pattern);
    if (p === null || p.tool !== WEBFETCH_TOOL) continue;
    if (p.glob.startsWith(DOMAIN_PREFIX)) {
      let want = p.glob.slice(DOMAIN_PREFIX.length).toLowerCase();
      if (want.startsWith(SUBDOMAIN_MARK)) want = want.slice(SUBDOMAIN_MARK.length);
      if (host !== null && want !== "" && (host === want || host.endsWith("." + want))) return pattern;
      continue;
    }
    if (matchCommand(p.glob, url)) return pattern;
  }
  return null;
}
function lowerHead(text) {
  let k = 0;
  while (k < text.length && !WHITESPACE.includes(text[k])) k++;
  const head2 = text.slice(0, k);
  const low = head2.toLowerCase();
  return low === head2 ? text : low + text.slice(k);
}

// src/prompt/_generated.ts
var TOOL_DESCRIPTIONS = Object.freeze({
  ctx_execute: 'Example: `ctx_execute({language:"shell",code:"git log --oneline -5"})`. Required: language, code.\nWrite code that prints only the answer, not the raw data. Runs code on the host as the user, in the project directory (shell, powershell, javascript, typescript, python, or another runtime on PATH); only what the code prints comes back. For a large file, set `file` to its local path: the code gets it in the CTX_FILE environment variable. Set `intent` when output may be large: the matching sections come back and the full output is indexed for ctx_search. `timeoutMs` defaults to 600000; then the whole process tree is killed.',
  ctx_batch: 'Example: `ctx_batch({commands:["git log --oneline -5"],queries:["recent changes"]})`. Required: commands, queries.\nRuns several shell commands, then answers several search queries over their combined output, in one call. Use it to collect facts from more than one command at once, for example test results plus recent commits, when you need specific answers rather than the full text. Returns the matching sections and a one-line footer.',
  ctx_index: 'Example: `ctx_index({path:"docs/api.md"})`. Required: one of path, content, url.\nStores content so it can be searched later: a local file or folder (nested .gitignore files are respected), raw text, or a URL, which is fetched and converted to Markdown. Use it for documentation or large files you will query more than once, then use ctx_search instead of reading the content again. Returns the source label and how many chunks were stored.',
  ctx_search: 'Example: `ctx_search({queries:["auth middleware"]})`. Required: queries.\nSearches content stored with ctx_index and earlier sandbox output in this project. Memory files such as AGENTS.md are searched too. Pass several queries in one call. By default it searches the current worktree; set `scope` to `project` for all worktrees or `session` for this session only. Results from the current session rank first, then by relevance, ranked with measurably better recall than plain keyword search. Set `sort` to `timeline` for oldest-first order across this session, prior sessions and memory, paged with `after`; `offset` is for relevance order only. Set `source` to `decision` to search only rows where the user answered a question. Every hit names its source. Set `source` with queries `[""]` to read that source whole, in order, a full page per call; `More:` gives the next `offset`. When nothing matches, the reply states the scope and how many sources are indexed.',
  ctx_resume: "Example: `ctx_resume({})`. Required: none.\nReturns a summary of up to 2 KB for this session: the last task and user request, files changed, open errors, and search terms for ctx_search. A large row is shown as a pointer line instead of its full text; call `ctx_resume(seq: N)` with that line's number to read the full row. Call it with no `seq` to get the state block on demand. Use it after the conversation was compacted or resumed, before you repeat earlier work.",
  ctx_stats: "Example: `ctx_stats({})`. Required: none.\nReports the bytes context-mode kept out of the chat: a text report (bars, per tool, per agent) and a Markdown table. Show the text block to the user unchanged, in a code block. Use it when the user asks what it saved.",
  ctx_doctor: "Example: `ctx_doctor({})`. Required: none.\nChecks this context-mode install and reports a table with one row per check: version, Node and node:sqlite, host config and hooks for this agent, MCP connection, project and worktree, database health, index contents, and hook timing. Each failed row names its cause, the fix and a docs link. Use it when the user asks whether context-mode works, or after a context-mode error. Run each Fix first, then call ctx_doctor again. If a FAIL stays, show the user the report file it names (it holds paths and environment details) and ask before you run the printed gh issue command.\n",
  ctx_upgrade: "Example: `ctx_upgrade({})`. Required: none.\nUpdates context-mode to the latest release for this agent and rewrites only context-mode's own entries in the host config. User entries and user settings such as hook timeouts are kept, and old entries are erased. Returns a table of what changed and whether a restart is needed. Use it only when the user asks to update context-mode.",
  ctx_purge: 'Example: `ctx_purge({source:"old-docs"})`. Required: one of session, source, project.\nDeletes stored data: one session, one indexed source, or everything stored for this project. This cannot be undone. Use it only when the user asks to forget or reset data.'
});
var READ_DENY_TEMPLATE = 'context-mode: {size} B file, over the one-read limit. Call ctx_execute({language:"shell",code:"cat \\"$CTX_FILE\\"",file:"{path}"})';
var READ_DENY_RANGE_TEMPLATE = `context-mode: {size}-byte file, over the one-read limit. Read "{path}" in parts with offset and limit, or sed -n '1,200p'.`;
var READ_DENY_PATH_RANGE_TEMPLATE = `context-mode: {size}-byte file, over the one-read limit. Read it in parts: read({"path":"{path}:1-200"}), or sed -n '1,200p'.`;

// src/core/policy/read-deny.ts
var SIZE = "{size}";
var PATH = "{path}";
function READ_DENY_MESSAGE(path4, size, prefix = "") {
  return prefixToolNames(READ_DENY_TEMPLATE, prefix).split(SIZE).join(String(size)).split(PATH).join(JSON.stringify(path4).slice(1, -1));
}
function READ_DENY_RANGE_MESSAGE(path4, size) {
  return READ_DENY_RANGE_TEMPLATE.split(SIZE).join(String(size)).split(PATH).join(path4);
}
function READ_DENY_PATH_RANGE_MESSAGE(path4, size) {
  return READ_DENY_PATH_RANGE_TEMPLATE.split(SIZE).join(String(size)).split(PATH).join(JSON.stringify(path4).slice(1, -1));
}

// src/core/policy/own-file.ts
import { extname, join as join5, resolve as resolve5, sep as sep3 } from "node:path";

// src/core/project/contain.ts
import { isAbsolute as isAbsolute3, join as join4, relative as relative2, resolve as resolve4, sep as sep2 } from "node:path";
var { lstatSync: lstatSync2, realpathSync: realpathSync3 } = process.getBuiltinModule("node:fs");
function real(p) {
  try {
    return realpathSync3.native(p);
  } catch {
    return void 0;
  }
}
function components(p) {
  return p.split(sep2).filter((c) => c !== "");
}
var rootReal = /* @__PURE__ */ new Map();
function realRoot(root) {
  const hit = rootReal.get(root);
  if (hit !== void 0) return hit;
  const r = real(root);
  if (r !== void 0) rootReal.set(root, r);
  return r;
}
function isInsideAny(roots, p) {
  if (roots.length === 0) return false;
  const q = real(p);
  if (q === void 0) return false;
  const qc = components(q);
  return roots.some((root) => {
    const r = realRoot(root);
    if (r === void 0) return false;
    const rc = components(r);
    return qc.length >= rc.length && rc.every((c, i) => c === qc[i]);
  });
}
function hasParentStep(cwd, p) {
  const parts2 = isAbsolute3(p) ? components(p) : [...components(cwd), ...components(p)];
  return parts2.includes("..");
}
var rootParts = /* @__PURE__ */ new Map();
function lexicalRoot(root) {
  let rc = rootParts.get(root);
  if (rc === void 0) {
    rc = components(resolve4(root));
    rootParts.set(root, rc);
  }
  return rc;
}
function isLexicallyInsideAny(roots, p) {
  if (roots.length === 0) return false;
  const raw = components(p);
  if (raw.includes("..")) return false;
  const qc = sep2 === "/" && isAbsolute3(p) ? raw.filter((c) => c !== ".") : components(resolve4(p));
  return roots.some((root) => {
    const rc = lexicalRoot(root);
    return qc.length >= rc.length && rc.every((c, i) => c === qc[i]);
  });
}

// src/core/policy/own-file.ts
var { readdirSync: readdirSync4, realpathSync: realpathSync4 } = process.getBuiltinModule("node:fs");
var SKILLS_DIR_NAME = "skills";
function ownDirsOf(agent, env) {
  const home = homeDirOf(env);
  if (home === null) return [];
  const shared = join5(home, ...SHARED_SKILLS_DIR);
  const own2 = agent === "claude-code" ? [claudeDirOf(env, home)] : agent === "codex" ? [codexDirOf(env, home)] : agent === "gemini" ? [geminiDirOf(env, home)] : agent === "copilot-cli" ? [copilotDirOf(env, home)] : agent === "kiro" ? [kiroDirOf(env, home)] : agent === "opencode" ? [opencodeDirOf(env, home)] : agent === "pi" ? [piAgentDirOf(env, home)] : agent === "vscode" ? [join5(home, ...AGENT_HOME_DIR.vscode), vscodeUserDirOf(env, home)] : [join5(home, ...AGENT_HOME_DIR[agent])];
  return [...own2, shared];
}
function isOwnFile(agent, cwd, p, env = process.env) {
  if (extname(p).toLowerCase() !== AGENT_FILE_EXT) return false;
  const dirs = ownDirsOf(agent, env);
  const abs = resolve5(cwd, p);
  return !hasParentStep(cwd, p) && isLexicallyInsideAny(dirs, abs) || isInsideAny(dirs, abs) || inLinkedSkill(dirs, abs);
}
function inLinkedSkill(dirs, abs) {
  const q = realOf(abs);
  if (q === void 0) return false;
  const qc = parts(q);
  const holds = (root) => {
    if (root === void 0) return false;
    const rc = parts(root);
    return qc.length >= rc.length && rc.every((c, i) => c === qc[i]);
  };
  const skillDirs = dirs.map((d, i) => i === dirs.length - 1 ? d : join5(d, SKILLS_DIR_NAME));
  for (const dir of skillDirs) {
    let entries;
    try {
      entries = readdirSync4(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    if (holds(realOf(dir))) return true;
    for (const e of entries) if (e.isSymbolicLink() && holds(realOf(join5(dir, e.name)))) return true;
  }
  return false;
}
function parts(p) {
  return p.split(sep3).filter((c) => c !== "");
}
function realOf(p) {
  try {
    return realpathSync4.native(p);
  } catch {
    return void 0;
  }
}

// src/core/policy/read-media.ts
import { extname as extname2 } from "node:path";
var { closeSync, openSync, readSync } = process.getBuiltinModule("node:fs");
function head(abs) {
  let fd = null;
  try {
    fd = openSync(abs, "r");
    const buf = Buffer.alloc(READ_MEDIA_SNIFF_BYTES);
    const n = readSync(fd, buf, 0, READ_MEDIA_SNIFF_BYTES, 0);
    return buf.subarray(0, n);
  } catch {
    return null;
  } finally {
    if (fd !== null) closeSync(fd);
  }
}
function isMediaRead(agent, abs) {
  const types = READ_MEDIA_BY_AGENT[agent] ?? [];
  if (types.length === 0) return false;
  const ext = extname2(abs).toLowerCase();
  const named = types.filter((t) => READ_MEDIA_TYPES[t].exts.includes(ext));
  if (named.length === 0) return false;
  const bytes3 = head(abs);
  if (bytes3 === null) return false;
  return named.some((t) => READ_MEDIA_TYPES[t].sig.every((s) => s.bytes.every((b, i) => bytes3[s.at + i] === b)));
}

// src/core/policy/decide.ts
var { statSync: statSync3 } = process.getBuiltinModule("node:fs");
var BASH = "Bash";
var READ = "Read";
var WEBFETCH = "WebFetch";
var CTX_EXECUTE = "ctx_execute";
var CTX_BATCH = "ctx_batch";
var CTX_INDEX = "ctx_index";
var SHELL_LANGUAGE = "shell";
var FLAG_ON2 = "1";
var OPT3 = "-";
var LONG_OPT3 = "--";
var OPT_VALUE2 = "=";
var HOST_SEP = ".";
var SED_RANGE_SEP = ",";
var SED_PRINT = "p";
var SED_SCRIPT_FLAGS = ["-e", "--expression"];
var EXE_SUFFIX = ".exe";
var COMMAND_STARTS = ";&|(`\n\r";
var POWERSHELL = "PowerShell";
var POWERSHELL_NAMES = ["powershell", "pwsh"];
var VAR_MARK = "$";
var VAR_OPEN = "${";
var VAR_CLOSE = "}";
var VAR_DEFAULT_OPS = [":-", "-", ":=", "="];
var BASE64_EXTRA = "-_=+/";
var PYTHON = "python";
var NODE_EVAL = ["-e", "--eval", "-p", "--print"];
var PS_COMMAND = ["-c", "-C", "-command", "-Command"];
var INLINE_CODE_FLAGS = /* @__PURE__ */ new Map([
  [PYTHON, ["-c"]],
  ["py", ["-c"]],
  ["node", NODE_EVAL],
  ["bun", NODE_EVAL],
  ["ruby", ["-e"]],
  ["perl", ["-e", "-E"]],
  ["php", ["-r"]],
  ["pwsh", PS_COMMAND],
  ["powershell", PS_COMMAND]
]);
var ALLOW = Object.freeze({ kind: "allow" });
var deny = (reason) => ({ kind: "deny", reason });
var str = (v) => typeof v === "string" ? v : void 0;
var present = (v) => v !== void 0 && v !== null;
var has = (list2, v) => list2.includes(v);
function decide(ev, row, userDeny, root = ev.cwd, userAsk = []) {
  const tool = ev.tool;
  if (tool === void 0) return ALLOW;
  const canonical = tool.canonicalName;
  const input = tool.input;
  let rules;
  if (userDeny === null) {
    if (process.env[REQUIRE_SECURITY_ENV] === FLAG_ON2) return deny(prefixToolNames(POLICY_UNREADABLE_LINE, row.toolNamePrefix));
    process.stderr.write(POLICY_UNREADABLE_WARNING + "\n");
    rules = [];
  } else rules = userDeny;
  const hit = userDenyHit(canonical, input, ev.cwd, rules, root);
  if (hit !== null) return deny(USER_DENY_REASON_PREFIX + hit);
  if (canonical === CTX_EXECUTE || canonical === CTX_BATCH || canonical === CTX_INDEX || canonical === BASH && runWrapperCommand(str(input.command) ?? "") !== null) {
    const askHit = userDenyHit(canonical, input, ev.cwd, userAsk, root);
    if (askHit !== null) return { kind: "ask", reason: USER_ASK_REASON_PREFIX + askHit };
  }
  if (canonical === WEBFETCH) return webFetch(input, row);
  if (canonical === BASH) return bash(ev, row, input, rules, root);
  if (canonical === READ) return read(ev, row, input, root);
  return ALLOW;
}
function denyMessage(kind, match, row, intent) {
  const web = kind === "webfetch";
  const tool = web ? DENY_WEBFETCH_TOOLS.map((t) => row.toolNamePrefix + t).join(DENY_WEBFETCH_JOIN) : row.toolNamePrefix + DENY_EXEC_TOOL;
  const call = web ? JSON.stringify({ url: match }) : JSON.stringify({ language: SHELL_LANGUAGE, code: match, intent: intent ?? DENY_INTENT_DEFAULT });
  return [DENY_PREFIX + DENY_WHAT[kind] + DENY_WHAT_SUFFIX, DENY_RUN_HERE_LINE, DENY_TOOL_LABEL + tool, call].join("\n");
}
function readPath(input) {
  for (const k of READ_PATH_KEYS) {
    const p = str(input[k]);
    if (p !== void 0 && p !== "") return p;
  }
  return void 0;
}
function readPaths(input) {
  const one = readPath(input);
  const many = Array.isArray(input[READ_PATH_LIST_KEY]) ? input[READ_PATH_LIST_KEY].filter((p) => typeof p === "string" && p !== "") : [];
  return one === void 0 ? many : [one, ...many];
}
function worktreeOf(root) {
  return typeof root === "string" ? root : root.worktree;
}
function ruleBases(cwd, root) {
  const out = [cwd];
  const wt = worktreeOf(root);
  if (!out.includes(wt)) out.push(wt);
  const start = typeof root === "string" ? void 0 : root.startDir;
  if (start !== void 0 && !out.includes(start)) out.push(start);
  return out;
}
function userDenyHit(canonical, input, cwd, rules, root = cwd) {
  if (rules.length === 0) return null;
  const bases = ruleBases(cwd, root);
  const readRule = (p, from) => readRuleHit(resolve6(from, p), rules, { projectDirs: bases });
  if (canonical === BASH) {
    const cmd = str(input.command);
    if (cmd === void 0) return null;
    const inner = runWrapperCommand(cmd);
    return matchesAnyDenyPattern(cmd, rules) ?? (inner === null ? null : shellHit(inner, rules));
  }
  if (canonical === READ) {
    for (const p of readPaths(input)) {
      const h = readRule(p, cwd);
      if (h !== null) return h;
    }
    return null;
  }
  if (canonical === CTX_EXECUTE) {
    const file = str(input.file);
    const byFile = file === void 0 || file === "" ? null : readRule(file, worktreeOf(root));
    if (byFile !== null) return byFile;
    const code = str(input.code);
    if (code === void 0) return null;
    if (isShellLanguage(input.language)) return shellHit(code, rules);
    return (isPowerShellLanguage(input.language) ? codeTextHit(code, rules, POWERSHELL) : null) ?? codeTextHit(code, rules);
  }
  if (canonical === CTX_INDEX) {
    const url = str(input.url);
    if (url !== void 0 && url !== "") return webFetchRuleHit(url, rules);
    const path4 = str(input.path);
    return path4 === void 0 || path4 === "" ? null : readRule(path4, worktreeOf(root));
  }
  if (canonical === CTX_BATCH && Array.isArray(input.commands)) {
    for (const c of input.commands) {
      const h = typeof c === "string" ? shellHit(c, rules) : null;
      if (h !== null) return h;
    }
  }
  return null;
}
function isShellLanguage(language) {
  if (typeof language !== "string") return false;
  let name = language.toLowerCase();
  const slash = Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\"));
  if (slash >= 0) name = name.slice(slash + 1);
  if (name.endsWith(EXE_SUFFIX)) name = name.slice(0, name.length - EXE_SUFFIX.length);
  return name === SHELL_LANGUAGE || has(SHELL_FAMILY, name);
}
function isPowerShellLanguage(language) {
  if (typeof language !== "string") return false;
  let name = language.toLowerCase();
  const slash = Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\"));
  if (slash >= 0) name = name.slice(slash + 1);
  if (name.endsWith(EXE_SUFFIX)) name = name.slice(0, name.length - EXE_SUFFIX.length);
  return has(POWERSHELL_NAMES, name);
}
function shellHit(cmd, rules) {
  const whole = matchesAnyDenyPattern(cmd, rules);
  if (whole !== null) return whole;
  const parsed = parseShell(cmd);
  if (!parsed.ok) return couldMatchRule(cmd, rules);
  return commandsHit(cmd, unwrap(parsed.commands), rules, true);
}
function commandsHit(cmd, cmds, rules, inline) {
  if (rules.length === 0) return null;
  let vars = null;
  let stdin = false;
  for (const c of cmds) {
    const h = segmentHit(c, rules) ?? (inline ? inlineCodeHit(c, rules) : null);
    if (h !== null) return h;
    if (c.readsStdin === true) stdin = true;
    const v = varName(c.argv0);
    if (v === null) continue;
    vars ??= assignments(cmd);
    for (const value of [...vars.get(v.name) ?? [], ...v.fallback === null ? [] : [v.fallback]]) {
      const words2 = value.split(" ").filter((w) => w !== "");
      if (words2.length === 0) continue;
      const as = { ...c, argv0: baseName(words2[0]), args: [...words2.slice(1), ...c.args], raw: [value, ...c.args].join(" ") };
      const vh = segmentHit(as, rules);
      if (vh !== null) return vh;
    }
  }
  return stdin ? codeTextHit(cmd, rules) : null;
}
function varName(word) {
  if (!word.startsWith(VAR_MARK)) return null;
  const braced = word.startsWith(VAR_OPEN);
  const body = braced ? word.endsWith(VAR_CLOSE) ? word.slice(VAR_OPEN.length, word.length - VAR_CLOSE.length) : null : word.slice(VAR_MARK.length);
  if (body === null || body === "") return null;
  let k = 0;
  while (k < body.length && isVarChar(body[k])) k++;
  if (k === 0) return null;
  const name = body.slice(0, k);
  if (k === body.length) return { name, fallback: null };
  if (!braced) return null;
  for (const op of VAR_DEFAULT_OPS) if (body.startsWith(op, k)) return { name, fallback: body.slice(k + op.length) };
  return null;
}
function isVarChar(ch) {
  return ch >= "a" && ch <= "z" || ch >= "A" && ch <= "Z" || ch >= "0" && ch <= "9" || ch === "_";
}
function assignments(cmd) {
  const out = /* @__PURE__ */ new Map();
  for (const t of lex(cmd)) {
    if (t.kind !== "word" || !isAssignment(t.text)) continue;
    const eq = t.text.indexOf("=");
    const name = t.text.slice(0, t.text[eq - 1] === "+" ? eq - 1 : eq);
    const list2 = out.get(name) ?? [];
    list2.push(dequote(t.text.slice(eq + 1)));
    out.set(name, list2);
  }
  return out;
}
function runWrapperCommand(cmd) {
  if (!cmd.includes(RUN_WRAPPER_FILE)) return null;
  const parsed = parseShell(cmd);
  if (!parsed.ok) return null;
  const found = [];
  for (const c of unwrap(parsed.commands)) {
    if (toolName(c.argv0) !== RUN_WRAPPER_NODE || c.args.length < RUN_WRAPPER_MIN_ARGS) continue;
    const file = c.args[0].split("\\").join("/");
    if (baseName(file) !== RUN_WRAPPER_FILE || !isBase64Url(c.args[1])) continue;
    found.push(Buffer.from(c.args[1], "base64url").toString("utf8"));
  }
  return found.length === 0 ? null : found.join("\n");
}
function isBase64Url(word) {
  if (word === "") return false;
  for (const ch of word) if (!isVarChar(ch) && !BASE64_EXTRA.includes(ch)) return false;
  return true;
}
function inlineCodeHit(c, rules) {
  if (rules.length === 0) return null;
  let name = c.argv0.toLowerCase();
  if (name.endsWith(EXE_SUFFIX)) name = name.slice(0, name.length - EXE_SUFFIX.length);
  const flags = INLINE_CODE_FLAGS.get(name.startsWith(PYTHON) ? PYTHON : name);
  if (flags === void 0) return null;
  for (let i = 0; i + 1 < c.args.length; i++) {
    if (!flags.includes(c.args[i])) continue;
    const h = codeTextHit(c.args[i + 1], rules);
    if (h !== null) return h;
  }
  return null;
}
function segmentHit(c, rules) {
  if (rules.length === 0) return null;
  const hit = matchesAnyDenyPattern([c.argv0, ...c.args].join(" "), rules) ?? matchesAnyDenyPattern(c.raw, rules);
  if (hit !== null || c.wrapperLevels === void 0) return hit;
  for (const level of c.wrapperLevels) {
    const h = matchesAnyDenyPattern(level, rules);
    if (h !== null) return h;
  }
  return null;
}
function couldMatchRule(text, rules) {
  if (rules.length === 0) return null;
  const from = new Uint8Array(text.length + 1);
  let pending2 = false;
  for (let k = 0; k <= text.length; k++) {
    if (k === 0 || COMMAND_STARTS.includes(text.charAt(k - 1))) pending2 = true;
    if (pending2 && (k === text.length || text.charAt(k).trim() !== "")) {
      from[k] = 1;
      pending2 = false;
    }
  }
  return denyPatternFromAny(text, rules, from);
}
function couldMatch(text, rules) {
  return couldMatchRule(text, rules) !== null;
}
function neverDenied(url) {
  let host;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return NEVER_DENY_HOSTS.some((h) => host === h || host.endsWith(HOST_SEP + h));
}
function webFetch(input, row) {
  const url = str(input.url) ?? "";
  return neverDenied(url) ? ALLOW : deny(denyMessage("webfetch", url, row));
}
function bash(ev, row, input, rules, root) {
  const cmd = str(input.command) ?? "";
  const parsed = parseShell(cmd);
  if (!parsed.ok) return couldMatch(cmd, rules) ? deny(prefixToolNames(PARSE_ERROR_DENY_LINE, row.toolNamePrefix)) : psShellDump(ev, cmd, row, root) ?? ALLOW;
  const cmds = unwrap(parsed.commands);
  const h = commandsHit(cmd, cmds, rules, false);
  if (h !== null) return deny(USER_DENY_REASON_PREFIX + h);
  if (!hasReplace(row) || isSubagentCall(ev)) {
    for (const c of cmds) {
      const kind = denyKind(c);
      if (kind !== null) return deny(denyMessage(kind, cmd, row, str(input.description)));
    }
  }
  return shellDump(ev, cmds, row, root) ?? psShellDump(ev, cmd, row, root) ?? ALLOW;
}
function denyKind(c) {
  const name = toolName(c.argv0);
  if (has(CURL_COMMANDS, name) && bodyReachesOutput(name, c)) return "curl";
  if (inlineHttp(c.raw)) return "http";
  if (has(BUILD_COMMANDS, name)) return "build";
  return null;
}
function bodyReachesOutput(name, c) {
  if (c.redirectsToFile) return !quiet(name, c.args);
  return !c.endsInBoundedSink;
}
function quiet(name, args) {
  const flag = CURL_SILENT_FLAGS[name];
  let silent = false;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === LONG_OPT3) break;
    if (has(CURL_VERBOSE_FLAGS, a)) return false;
    if (a === CURL_DUMP_HEADER_FLAG && args[k + 1] === OPT3) return false;
    if (a === flag.long || a.startsWith(OPT3) && !a.startsWith(LONG_OPT3) && a.includes(flag.short, OPT3.length)) silent = true;
  }
  return silent;
}
function inlineHttp(raw) {
  const low = raw.toLowerCase();
  for (const call of INLINE_HTTP_CALLS) if (low.includes(call)) return true;
  for (let i = low.indexOf(FETCH_CALL); i >= 0; i = low.indexOf(FETCH_CALL, i + 1)) {
    const q = low.charAt(i + FETCH_CALL.length);
    if (q !== "" && FETCH_QUOTES.includes(q) && low.startsWith(HTTP_SCHEME, i + FETCH_CALL.length + q.length)) return true;
  }
  return false;
}
var CD_COMMAND = "cd";
function fileSize(abs) {
  try {
    const st = statSync3(abs);
    return st.isFile() ? st.size : -1;
  } catch {
    return -1;
  }
}
function bigDeny(ev, row, cwd, p, size, root) {
  const abs = resolve6(cwd, p);
  if (size <= OUTPUT_CAP || isOwnFile(ev.agent, cwd, p)) return null;
  if (executeCanOpen(root, abs)) return deny(READ_DENY_MESSAGE(abs, size, row.toolNamePrefix));
  return deny(ev.agent === PATH_RANGE_AGENT ? READ_DENY_PATH_RANGE_MESSAGE(abs, size) : READ_DENY_RANGE_MESSAGE(abs, size));
}
function executeCanOpen(root, abs) {
  if (typeof root === "string") return isInsideAny([root], abs);
  if (isInsideAny([root.worktree], abs)) return true;
  try {
    return isInsideAny(root.containmentRoots ?? [root.containmentRoot], abs);
  } catch {
    return false;
  }
}
function read(ev, row, input, root) {
  if (!present(input.offset) && !present(input.limit) && !isScriptCall(ev)) {
    for (const p of readPaths(input)) {
      const abs = resolve6(ev.cwd, p);
      const size = fileSize(abs);
      if (size > OUTPUT_CAP && !isMediaRead(ev.agent, abs)) {
        const d = bigDeny(ev, row, ev.cwd, p, size, root);
        if (d !== null) return d;
      }
    }
  }
  return ALLOW;
}
function shellDump(ev, cmds, row, root) {
  if (row.nativeTools.read !== void 0 && row.nativeTools.read.length > 0 && dumpRunsThenReplaces(row)) return null;
  let dir = ev.cwd;
  let verdict = null;
  for (const c of cmds) {
    const name = c.argv0.toLowerCase();
    if (name === CD_COMMAND && c.args.length === 1 && c.insideConstruct === void 0) dir = resolve6(dir, c.args[0]);
    if (c.redirectsToFile || c.endsInBoundedSink || c.pipesOut === true || c.insideConstruct !== void 0) continue;
    if (!has(SHELL_DUMP_COMMANDS, name)) continue;
    const d = dumpTarget(name, c.args);
    if (d === null) continue;
    if (d.bounded) {
      verdict = ALLOW;
      continue;
    }
    const abs = resolve6(dir, d.file);
    const big = bigDeny(ev, row, dir, d.file, fileSize(abs), root);
    if (big !== null) return big;
  }
  return verdict;
}
function psShellDump(ev, cmd, row, root) {
  if (row.nativeTools.read !== void 0 && row.nativeTools.read.length > 0 && dumpRunsThenReplaces(row)) return null;
  for (const abs of psDumpFiles(cmd, ev.cwd)) {
    const d = bigDeny(ev, row, ev.cwd, abs, fileSize(abs), root);
    if (d !== null) return d;
  }
  return null;
}
var allDigits2 = (s) => s !== "" && [...s].every((ch) => ch >= "0" && ch <= "9");
function countFlag(a, next) {
  const bounds = (flag, n) => !has(DUMP_BYTE_FLAGS, flag) || n !== void 0 && allDigits2(n) && Number(n) <= OUTPUT_CAP;
  if (has(DUMP_COUNT_FLAGS, a)) return { skip: 1, bounded: bounds(a, next) };
  for (const f of DUMP_COUNT_FLAGS) {
    const at2 = f.startsWith(LONG_OPT3) ? f + OPT_VALUE2 : f;
    if (a.startsWith(at2)) return { skip: 0, bounded: bounds(f, a.slice(at2.length)) };
  }
  return a.startsWith(OPT3) && allDigits2(a.slice(OPT3.length)) ? { skip: 0, bounded: true } : null;
}
function sedScript(script) {
  if (script === SED_PRINT) return "all";
  if (!script.endsWith(SED_PRINT)) return null;
  const body = script.slice(0, script.length - SED_PRINT.length);
  const comma = body.indexOf(SED_RANGE_SEP);
  const range = comma < 0 ? allDigits2(body) : allDigits2(body.slice(0, comma)) && allDigits2(body.slice(comma + SED_RANGE_SEP.length));
  return range ? "range" : null;
}
function dumpTarget(name, args) {
  const files = [];
  let bounded = false;
  let quietSed = false;
  let script;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (has(DUMP_COUNT_COMMANDS, name)) {
      const count = countFlag(a, args[k + 1]);
      if (count !== null) {
        bounded = count.bounded;
        k += count.skip;
        continue;
      }
    }
    if (name === SED_COMMAND && has(SED_QUIET_FLAGS, a)) {
      quietSed = true;
      continue;
    }
    if (name === SED_COMMAND && has(SED_SCRIPT_FLAGS, a)) {
      script = args[k + 1];
      k++;
      continue;
    }
    if (a.startsWith(OPT3) && a !== OPT3) continue;
    files.push(a);
  }
  if (name === SED_COMMAND) {
    if (!quietSed) return null;
    if (script === void 0) script = files.shift();
    const kind = script === void 0 ? null : sedScript(script);
    if (kind === null) return null;
    bounded = kind === "range";
  }
  if (name === JQ_COMMAND) {
    if (files.shift() !== JQ_WHITELIST.identity) return null;
  }
  return files.length === 1 && files[0] !== OPT3 ? { file: files[0], bounded } : null;
}

// src/core/policy/ask-grant.ts
import { join as join7 } from "node:path";

// src/core/project/sha256.ts
var K = new Uint32Array([
  1116352408,
  1899447441,
  3049323471,
  3921009573,
  961987163,
  1508970993,
  2453635748,
  2870763221,
  3624381080,
  310598401,
  607225278,
  1426881987,
  1925078388,
  2162078206,
  2614888103,
  3248222580,
  3835390401,
  4022224774,
  264347078,
  604807628,
  770255983,
  1249150122,
  1555081692,
  1996064986,
  2554220882,
  2821834349,
  2952996808,
  3210313671,
  3336571891,
  3584528711,
  113926993,
  338241895,
  666307205,
  773529912,
  1294757372,
  1396182291,
  1695183700,
  1986661051,
  2177026350,
  2456956037,
  2730485921,
  2820302411,
  3259730800,
  3345764771,
  3516065817,
  3600352804,
  4094571909,
  275423344,
  430227734,
  506948616,
  659060556,
  883997877,
  958139571,
  1322822218,
  1537002063,
  1747873779,
  1955562222,
  2024104815,
  2227730452,
  2361852424,
  2428436474,
  2756734187,
  3204031479,
  3329325298
]);
var H0 = [1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225];
var rotr = (x, n) => x >>> n | x << 32 - n;
function sha256Hex(text) {
  const msg = Buffer.from(text, "utf8");
  const bitLen = msg.length * 8;
  const total = Math.ceil((msg.length + 9) / 64) * 64;
  const buf = Buffer.alloc(total);
  msg.copy(buf);
  buf[msg.length] = 128;
  buf.writeUInt32BE(Math.floor(bitLen / 4294967296), total - 8);
  buf.writeUInt32BE(bitLen >>> 0, total - 4);
  const h = H0.slice();
  const w = new Uint32Array(64);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = buf.readUInt32BE(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ w[i - 15] >>> 3;
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ w[i - 2] >>> 10;
      w[i] = w[i - 16] + s0 + w[i - 7] + s1 >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + (e & f ^ ~e & g) + K[i] + w[i] >>> 0;
      const t2 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + (a & b ^ a & c ^ b & c) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = d + t1 >>> 0;
      d = c;
      c = b;
      b = a;
      a = t1 + t2 >>> 0;
    }
    h[0] = h[0] + a >>> 0;
    h[1] = h[1] + b >>> 0;
    h[2] = h[2] + c >>> 0;
    h[3] = h[3] + d >>> 0;
    h[4] = h[4] + e >>> 0;
    h[5] = h[5] + f >>> 0;
    h[6] = h[6] + g >>> 0;
    h[7] = h[7] + hh >>> 0;
  }
  return h.map((x) => x.toString(16).padStart(8, "0")).join("");
}

// src/core/policy/ask-grant.ts
var { mkdirSync: mkdirSync3, readdirSync: readdirSync5, rmSync: rmSync2, statSync: statSync4, unlinkSync, writeFileSync, readFileSync: readFileSync4 } = process.getBuiltinModule("node:fs");
var RUN_GRANT_KEY = "run.mjs\0";
function grantFile(projectDir, callId) {
  return join7(projectDir, ASK_GRANTS_DIR, sha256Hex(callId));
}
function takeAskGrant(projectDir, callId, tool, now = Date.now()) {
  if (callId === void 0 || callId === "") return false;
  const f = grantFile(projectDir, callId);
  try {
    const st = statSync4(f, { throwIfNoEntry: false });
    if (st === void 0) return false;
    const named = readFileSync4(f, "utf8");
    unlinkSync(f);
    return named === tool && now - st.mtimeMs <= ASK_GRANT_TTL_MS;
  } catch {
    return false;
  }
}

// src/core/project/resolve.ts
import { dirname as dirname3, isAbsolute as isAbsolute4, join as join8, resolve as resolve7 } from "node:path";
var { existsSync: existsSync3, readFileSync: readFileSync5, realpathSync: realpathSync5, statSync: statSync5 } = process.getBuiltinModule("node:fs");
function sourceOf(agent) {
  switch (agent) {
    case "claude-code":
      return "env:CLAUDE_PROJECT_DIR";
    case "codex":
    case "copilot-cli":
    case "kiro":
      return "arg:--agent+cwd";
    case "vscode":
      return "arg:workspaceFolder";
    case "gemini":
    case "qwen":
    case "zcode":
    case "opencode":
      return "spawn-cwd";
    case "pi":
    case "omp":
      return "pi:ctx.cwd";
  }
}
function present2(v) {
  return v === void 0 || v === "" ? void 0 : v;
}
function dirOf(kind, src) {
  switch (kind) {
    case "env:CLAUDE_PROJECT_DIR":
      return present2(src.env.CLAUDE_PROJECT_DIR) ?? present2(src.cwd) ?? process.cwd();
    case "arg:--agent+cwd":
    case "spawn-cwd":
      return present2(src.cwd);
    case "arg:workspaceFolder": {
      const i = src.argv.indexOf(WORKSPACE_FOLDER_FLAG);
      return i < 0 ? void 0 : present2(src.argv[i + 1]);
    }
    case "pi:ctx.cwd":
      return present2(src.piCwd);
  }
}
function gitDirs(dir) {
  let cur = nearestRealDir(dir);
  const start = cur;
  for (; ; ) {
    const gitDir = gitDirAt(join8(cur, GIT_DIR_NAME));
    if (gitDir !== null) {
      const common = firstLine(join8(gitDir, GIT_COMMONDIR_FILE));
      return { commonDir: realpathSync5.native(common === null ? gitDir : resolve7(gitDir, common)), worktree: cur, start };
    }
    const up = dirname3(cur);
    if (up === cur) return { commonDir: null, start };
    cur = up;
  }
}
function nearestRealDir(dir) {
  const walk2 = isAbsolute4(dir);
  for (let d = walk2 ? resolve7(dir) : dir; ; ) {
    try {
      return realpathSync5.native(d);
    } catch {
      const up = dirname3(d);
      if (!walk2 || up === d) throw new CtxError("NO_GIT_DIR", { path: dir });
      d = up;
    }
  }
}
function gitDirAt(dotGit) {
  let gitDir;
  try {
    if (statSync5(dotGit).isDirectory()) {
      gitDir = dotGit;
    } else {
      const line = firstLine(dotGit);
      if (line === null || !line.startsWith(GITDIR_FILE_PREFIX)) return null;
      gitDir = resolve7(dirname3(dotGit), line.slice(GITDIR_FILE_PREFIX.length));
    }
  } catch {
    return null;
  }
  return existsSync3(join8(gitDir, GIT_HEAD_FILE)) ? gitDir : null;
}
function firstLine(file) {
  let text;
  try {
    text = readFileSync5(file, "utf8");
  } catch {
    return null;
  }
  const nl = text.indexOf("\n");
  const line = (nl < 0 ? text : text.slice(0, nl)).trim();
  return line === "" ? null : line;
}
function git(dir, args) {
  const { spawnSync: spawnSync2 } = process.getBuiltinModule("node:child_process");
  const r = spawnSync2("git", args, { cwd: dir, shell: false, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  if (r.error !== void 0 || r.status !== 0) throw new CtxError("NO_GIT_DIR", { path: dir });
  return r.stdout.split("\n").filter((l) => l !== "");
}
function realOrUndefined(p) {
  try {
    return realpathSync5.native(p);
  } catch {
    return void 0;
  }
}
function containmentRootsOf(dir) {
  let lines;
  try {
    lines = git(dir, ["worktree", "list", "--porcelain"]);
  } catch {
    return [dir];
  }
  const out = [dir];
  let last;
  for (const l of lines) {
    if (l.startsWith(GIT_WORKTREE_LINE_PREFIX)) {
      last = realOrUndefined(l.slice(GIT_WORKTREE_LINE_PREFIX.length));
      if (last !== void 0 && !out.includes(last)) out.push(last);
    } else if (l === GIT_BARE_LINE && last !== void 0 && last !== dir) {
      out.splice(out.indexOf(last), 1);
      last = void 0;
    }
  }
  return out;
}
function resolveProject(agent, src) {
  return resolveProjectFrom(sourceOf(agent), agent, src);
}
function resolveProjectFrom(source, agent, src) {
  const dir = dirOf(source, src);
  if (dir === void 0) throw new CtxError("NO_PROJECT", { kind: source });
  const repo = gitDirs(dir);
  const plain = repo.commonDir === null ? repo.start : void 0;
  const commonDir = repo.commonDir ?? repo.start;
  const worktree = repo.commonDir === null ? repo.start : repo.worktree;
  let key;
  let pdir;
  let roots;
  return {
    get projectKey() {
      key ??= sha256Hex(commonDir).slice(0, PROJECT_KEY_HEX_LEN);
      return key;
    },
    get projectDir() {
      pdir ??= join8(resolveConfigDir(process.env), PROJECTS_DIR_NAME, this.projectKey);
      return pdir;
    },
    get dbPath() {
      return join8(this.projectDir, DB_FILE_NAME);
    },
    worktree,
    startDir: repo.start,
    // D-SEC-RULE-FILES-1 (H2): the started folder's realpath, where Claude Code reads project settings
    // D-SEC-CONTAIN-1: the session's own worktree (messages name it); containmentRoots holds every root.
    containmentRoot: worktree,
    get containmentRoots() {
      roots ??= plain !== void 0 ? [plain] : containmentRootsOf(worktree);
      return roots;
    },
    agent,
    source
  };
}

// src/core/sandbox/cap.ts
import { StringDecoder } from "node:string_decoder";
function capBytes(s, cap) {
  const buf = Buffer.from(s, "utf8");
  const fullBytes = buf.length;
  if (fullBytes <= cap) return { text: s, cut: false, fullBytes };
  const text = new StringDecoder("utf8").write(buf.subarray(0, cap));
  return { text, cut: true, fullBytes };
}

// src/core/sandbox/env.ts
var NODE_PREFIX = "NODE_";
var OPTIONS_SUFFIX = "_OPTIONS";
var STRIPPED_KEYS = Object.freeze([
  "NODE_OPTIONS",
  "NODE_REPL_EXTERNAL_MODULE",
  "NODE_V8_COVERAGE",
  "BUN_OPTIONS",
  "DENO_OPTIONS"
]);
function isStripped(key) {
  const name = key.toUpperCase();
  if (STRIPPED_KEYS.includes(name)) return true;
  return name.startsWith(NODE_PREFIX) && name.endsWith(OPTIONS_SUFFIX);
}
var UTF8_DEFAULTS = Object.freeze({ PYTHONUTF8: "1" });
function buildChildEnv(parent, extra) {
  const env = {};
  for (const key of Object.keys(parent)) {
    const value = parent[key];
    if (value === void 0 || isStripped(key)) continue;
    env[key] = value;
  }
  const names = new Set(Object.keys(env).map((key) => key.toUpperCase()));
  for (const key of Object.keys(UTF8_DEFAULTS)) if (!names.has(key)) env[key] = UTF8_DEFAULTS[key];
  if (extra !== void 0) {
    for (const key of Object.keys(extra)) env[key] = extra[key];
  }
  return env;
}

// src/core/sandbox/runtimes.ts
import { accessSync, constants as fsConstants, statSync as statSync6 } from "node:fs";
import path2 from "node:path";

// src/core/sandbox/app-alias.ts
import { spawnSync } from "node:child_process";
import { lstatSync as lstatSync3 } from "node:fs";
import path from "node:path";
var checked = /* @__PURE__ */ new Map();
function runsAsAlias(full, env) {
  if (path.basename(path.dirname(full)).toLowerCase() !== WIN_APP_ALIAS_DIR) return false;
  let st;
  try {
    st = lstatSync3(full, { throwIfNoEntry: false });
  } catch {
    return false;
  }
  if (st === void 0) return false;
  const key = process.platform === "win32" ? full.toLowerCase() : full;
  const stamp = `${st.mtimeMs}:${st.size}`;
  const seen = checked.get(key);
  if (seen !== void 0 && seen.stamp === stamp) return seen.runs;
  const r = spawnSync(full, ["--version"], { env, shell: false, stdio: "ignore", timeout: APP_ALIAS_PROBE_TIMEOUT_MS, windowsHide: true });
  const runs = r.error === void 0 && r.status === 0;
  checked.set(key, { stamp, runs });
  return runs;
}

// src/core/sandbox/path-entries.ts
function pathEntries(value, platform = process.platform, delimiter = platform === "win32" ? ";" : ":") {
  const win = platform === "win32";
  return value.split(delimiter).map((e) => win && e.length >= 2 && e.startsWith('"') && e.endsWith('"') ? e.slice(1, -1) : e).filter(Boolean);
}
function envValue(env, name, platform = process.platform) {
  const exact = env[name];
  if (exact !== void 0 || platform !== "win32") return exact;
  const upper = name.toUpperCase();
  const key = Object.keys(env).find((k) => k.toUpperCase() === upper);
  return key === void 0 ? void 0 : env[key];
}

// src/core/sandbox/runtimes.ts
var PATHEXT_SEPARATOR = ";";
var WIN_STARTABLE_EXT = Object.freeze([".exe", ".com"]);
function isWin() {
  return process.platform === "win32";
}
function candidates(lang) {
  const win = isWin();
  switch (lang) {
    case "shell":
      return win ? [] : ["sh"];
    case "powershell":
      return ["pwsh", "pwsh.exe", "powershell.exe"];
    case "javascript":
    case "typescript":
      return ["node", "node.exe"];
    case "python":
      return win ? ["python.exe", "py.exe", "python"] : ["python3", "python"];
    default:
      return win ? [lang, lang + ".exe"] : [lang];
  }
}
function fileNames(name, pathExt) {
  if (!isWin() || path2.extname(name) !== "") return [name];
  return [...pathExt.map((ext) => name + ext), name];
}
function probe(full) {
  let st;
  try {
    st = statSync6(full, { throwIfNoEntry: false });
  } catch {
    return "unreadable";
  }
  if (st === void 0 || !st.isFile()) return "absent";
  if (isWin()) {
    const ext = path2.extname(full).toLowerCase();
    return ext === "" || WIN_STARTABLE_EXT.includes(ext) ? "runnable" : "absent";
  }
  try {
    accessSync(full, fsConstants.X_OK);
    return "runnable";
  } catch {
    return "absent";
  }
}
function isRunnable(full) {
  return probe(full) === "runnable";
}
function findRuntime(lang, env = process.env) {
  return lookupRuntime(lang, env).found;
}
function lookupRuntime(lang, env = process.env) {
  const unreadable = [];
  if (isWin() && WIN_SHELL_LANGS.includes(lang)) return { found: findGitBash(env), unreadable };
  const dirs = pathEntries(envValue(env, "PATH") ?? "", process.platform, path2.delimiter);
  const pathExt = isWin() ? (envValue(env, "PATHEXT") ?? PATHEXT_DEFAULT).split(PATHEXT_SEPARATOR).filter((e) => e !== "") : [];
  const names = candidates(lang);
  let shim = null;
  for (const dir of dirs) {
    for (const name of names) {
      for (const file of fileNames(name, pathExt)) {
        const full = path2.join(dir, file);
        const state = probe(full);
        if (state === "unreadable") unreadable.push(full);
        if (state !== "runnable") continue;
        if (!isWin() || path2.extname(full) !== "") return { found: full, unreadable };
        if (shim === null) shim = full;
      }
    }
  }
  if (shim !== null) return { found: shim, unreadable };
  return { found: unreadable.find((full) => runsAsAlias(full, env)) ?? null, unreadable };
}
function findGitBash(env) {
  const git2 = findRuntime(GIT_BIN, env);
  if (git2 === null) return null;
  for (const rel of GIT_BASH_RELATIVE) {
    const full = path2.resolve(path2.dirname(git2), ...rel);
    if (isRunnable(full)) return full;
  }
  return null;
}
var SUPPORTED_LANGUAGES = EXEC_LANGUAGES;
function noRuntimeError(lang) {
  if (isWin() && WIN_SHELL_LANGS.includes(lang)) return new CtxError("NO_GIT_BASH");
  if (SUPPORTED_LANGUAGES.includes(lang)) return new CtxError("NO_RUNTIME", { lang });
  return new CtxError("INVALID_ARGS", { field: "language " + JSON.stringify(lang), action: "pass " + EXEC_LANGUAGES.join(", ") + ", or the name of a program on PATH" });
}

// src/core/sandbox/spawn.ts
import { spawn as spawn2 } from "node:child_process";
import path3 from "node:path";

// src/core/sandbox/kill.ts
import { spawn } from "node:child_process";
function signalGroup(pid, signal) {
  try {
    process.kill(-pid, signal);
  } catch {
  }
}
function killTree(pid) {
  if (process.platform !== "win32") {
    signalGroup(pid, "SIGTERM");
    setTimeout(() => signalGroup(pid, "SIGKILL"), KILL_GRACE_MS).unref();
    return;
  }
  try {
    const t = spawn("taskkill", ["/F", "/T", "/PID", String(pid)], { stdio: "ignore", windowsHide: true });
    t.on("error", () => {
    });
    t.unref();
  } catch {
  }
}

// src/core/sandbox/spawn.ts
var NOT_STARTED = Object.freeze({ stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), exitCode: null, killed: null });
function startArgv(argv) {
  if (process.platform !== "win32" || path3.extname(argv[0]) !== "") return argv;
  const sh = findRuntime("shell");
  return sh === null ? null : [sh, ...argv];
}
function runProcess(argv, o) {
  return new Promise((resolve8) => {
    const isWin2 = process.platform === "win32";
    const start = startArgv(argv);
    if (start === null) return resolve8(NOT_STARTED);
    let child;
    try {
      child = spawn2(start[0], start.slice(1), {
        cwd: o.cwd,
        env: o.env,
        // D-1577-STDIN-NULL-1 (#1577): with no input the child's stdin is the null device, as in a terminal with
        // `< /dev/null`. An ended pipe is a socket on Unix (libuv socketpair), and a tool that reads a readable stdin
        // when given no path (rg searches stdin, not ./, when stdin is a file, FIFO or socket) found nothing.
        stdio: [o.stdin === void 0 ? "ignore" : "pipe", "pipe", "pipe"],
        shell: false,
        // Step 1: POSIX group leader so killTree's -pid reaches grandchildren.
        detached: !isWin2,
        // DEVIATIONS D-M2-T4-2: #384/#1154 (GP4/windows-hide-console-on-spawn); no-op on POSIX.
        windowsHide: true
      });
    } catch {
      return resolve8(NOT_STARTED);
    }
    const stdoutChunks = [];
    const stderrChunks = [];
    let killedBy = null;
    const maxBytes = o.maxBytes ?? COLLECT_MAX_BYTES;
    let collected = 0;
    let settled2 = false;
    let held = false;
    let exited = false;
    let graceTimer;
    let drainTimer;
    let stopTimer;
    const kill = () => {
      if (child.pid !== void 0) killTree(child.pid);
      if (stopTimer === void 0) stopTimer = setTimeout(() => finishHeld(true), KILL_GRACE_MS);
    };
    const onAbort = () => {
      if (killedBy !== null || settled2) return;
      killedBy = "cancel";
      clearTimeout(timer);
      kill();
    };
    const timer = setTimeout(() => {
      if (killedBy !== null || settled2) return;
      killedBy = "timeout";
      kill();
    }, o.timeoutMs);
    const settle = (exitCode, exitSignal = null) => {
      if (settled2) return;
      settled2 = true;
      clearTimeout(timer);
      clearTimeout(graceTimer);
      clearTimeout(drainTimer);
      clearTimeout(stopTimer);
      o.signal.removeEventListener("abort", onAbort);
      const over = killedBy === "output";
      resolve8({
        stdout: over ? Buffer.alloc(0) : Buffer.concat(stdoutChunks),
        stderr: over ? Buffer.alloc(0) : Buffer.concat(stderrChunks),
        exitCode,
        killed: killedBy,
        ...held ? { held: true } : {},
        ...exitCode === null && exitSignal !== null && killedBy === null ? { exitSignal } : {}
      });
    };
    const finishHeld = (force = false) => {
      if (settled2) return;
      const seen = chunkCount;
      setImmediate(() => {
        if (settled2 || !force && chunkCount !== seen) return;
        held = exited && killedBy === null && !(child.stdout.readableEnded && child.stderr.readableEnded);
        child.stdout.destroy();
        child.stderr.destroy();
        if (child.pid !== void 0) killTree(child.pid);
        settle(child.exitCode, child.signalCode);
      });
    };
    let chunkCount = 0;
    const bump = () => {
      chunkCount++;
      if (!exited || settled2) return;
      clearTimeout(graceTimer);
      graceTimer = setTimeout(finishHeld, PIPE_EOF_GRACE_MS);
    };
    const keep = (into, chunk) => {
      if (killedBy === "output") return;
      collected += chunk.length;
      if (collected > maxBytes) {
        stdoutChunks.length = 0;
        stderrChunks.length = 0;
        if (killedBy === null && !settled2) {
          killedBy = "output";
          clearTimeout(timer);
          kill();
        }
        return;
      }
      into.push(chunk);
      bump();
    };
    child.stdout.on("data", (chunk) => keep(stdoutChunks, chunk));
    child.stderr.on("data", (chunk) => keep(stderrChunks, chunk));
    child.on("close", (code, sig) => settle(code, sig));
    child.on("exit", () => {
      if (settled2) return;
      exited = true;
      graceTimer = setTimeout(finishHeld, PIPE_EOF_GRACE_MS);
      drainTimer = setTimeout(() => finishHeld(true), PIPE_DRAIN_MAX_MS);
    });
    child.on("error", () => settle(null));
    if (child.stdin !== null) {
      child.stdin.on("error", () => {
      });
      if (o.stdin !== void 0) child.stdin.write(o.stdin);
      child.stdin.end();
    }
    if (o.signal.aborted) onAbort();
    else o.signal.addEventListener("abort", onAbort, { once: true });
  });
}

// src/core/index/chunk.ts
var VOID_TAGS = /* @__PURE__ */ new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr"
]);
var RAW_TAGS = /* @__PURE__ */ new Set(["script", "style"]);
var encoder = new TextEncoder();
function chunkText(text, kind, maxBytes = MAX_CHUNK_BYTES) {
  const src = normalize(text);
  if (src.length === 0) return [];
  const cap = Math.max(4, Math.min(MAX_CHUNK_BYTES, Math.floor(maxBytes)));
  if (kind === "md") return mdChunks(src, cap, cap < MAX_CHUNK_BYTES);
  const blocks = kind === "html" ? htmlBlocks(src) : lineBlocks(src, false);
  return merge(src, blocks, kind !== "text", cap, cap < MAX_CHUNK_BYTES);
}
function mdChunks(src, cap, lineCut) {
  const out = [];
  const stack = [];
  let title = "";
  let run = [];
  const push2 = (text, bytes3) => {
    out.push({ ord: out.length, text, bytes: bytes3, title });
  };
  const flush = () => {
    if (run.length === 0) return;
    for (const c of merge(src, run, true, cap, lineCut)) push2(c.text, c.bytes);
    run = [];
  };
  for (const b of lineBlocks(src, true)) {
    if (b.heading !== void 0) {
      flush();
      while (stack.length > 0 && stack[stack.length - 1].level >= b.heading.level) stack.pop();
      stack.push(b.heading);
      title = stack.map((h) => h.text).join(" > ");
    }
    if (b.fence !== void 0 && utf8Bytes(src.slice(b.start, b.end)) > cap) {
      const pieces = fencePieces(src, b, b.fence, cap);
      if (pieces !== void 0) {
        flush();
        for (const p of pieces) push2(p, utf8Bytes(p));
        continue;
      }
    }
    run.push(b);
  }
  flush();
  return out;
}
function fencePieces(src, b, f, cap) {
  const opener = src.slice(b.start, f.openEnd);
  const closer = f.closeStart >= 0 ? src.slice(f.closeStart, b.end) : f.fence;
  const innerEnd = f.closeStart >= 0 ? Math.max(f.openEnd + 1, f.closeStart - 1) : b.end;
  const inner = src.slice(Math.min(f.openEnd + 1, innerEnd), innerEnd);
  const room = cap - utf8Bytes(opener) - utf8Bytes(closer) - 2;
  if (room < 16 || inner.length === 0) return void 0;
  return merge(inner, lineBlocks(inner, false), true, room, true).map((c) => opener + "\n" + c.text + "\n" + closer);
}
function normalize(text) {
  const lf = text.split("\r\n").join("\n");
  return lf.startsWith("\uFEFF") ? lf.slice(1) : lf;
}
function lineBlocks(src, md) {
  const out = [];
  let start = -1;
  let end = -1;
  let inTable = false;
  let fence = "";
  let heading;
  let fenceInfo;
  const close = () => {
    if (start >= 0) {
      const span = { start, end };
      if (heading !== void 0) span.heading = heading;
      if (fenceInfo !== void 0) span.fence = fenceInfo;
      out.push(span);
    }
    start = -1;
    heading = void 0;
    fenceInfo = void 0;
  };
  const add = (from, to, table) => {
    if (start < 0) start = from;
    end = to;
    inTable = table;
  };
  let pos = 0;
  while (pos <= src.length) {
    const nl = src.indexOf("\n", pos);
    const eol = nl < 0 ? src.length : nl;
    const line = src.slice(pos, eol);
    if (fence !== "") {
      add(pos, eol, false);
      if (closesFence(line, fence)) {
        fence = "";
        if (md && fenceInfo !== void 0) {
          fenceInfo.closeStart = pos;
          close();
        }
      }
    } else if (line.length === 0) {
      close();
    } else {
      const opener = md ? fenceOf(line) : "";
      const head2 = md && opener === "" ? headingOf(line) : void 0;
      const table = md && opener === "" && head2 === void 0 && line.includes("|");
      if (md && start >= 0 && (table !== inTable || opener !== "" || head2 !== void 0)) close();
      add(pos, eol, table);
      fence = opener;
      if (opener !== "") fenceInfo = { fence: opener, openEnd: eol, closeStart: -1 };
      if (head2 !== void 0) {
        heading = head2;
        close();
      }
    }
    pos = eol + 1;
  }
  close();
  return out;
}
function headingOf(line) {
  let i = 0;
  while (i < line.length && i < 4 && line[i] === " ") i += 1;
  if (i > 3) return void 0;
  let level = 0;
  while (i + level < line.length && line[i + level] === "#") level += 1;
  if (level < 1 || level > 6) return void 0;
  const after = line[i + level];
  if (after !== void 0 && after !== " " && after !== "	") return void 0;
  let text = line.slice(i + level).trim();
  let k = text.length;
  while (k > 0 && text[k - 1] === "#") k -= 1;
  if (k === 0) text = "";
  else if (k < text.length && (text[k - 1] === " " || text[k - 1] === "	")) text = text.slice(0, k).trim();
  return { level, text };
}
function fenceOf(line) {
  const t = line.trimStart();
  if (!t.startsWith("```") && !t.startsWith("~~~")) return "";
  let n = 0;
  while (n < t.length && t[n] === t[0]) n += 1;
  return t.slice(0, n);
}
function closesFence(line, fence) {
  const t = line.trim();
  if (t.length < fence.length) return false;
  for (let i = 0; i < t.length; i += 1) if (t[i] !== fence[0]) return false;
  return true;
}
function htmlBlocks(src) {
  const out = [];
  const open = /* @__PURE__ */ new Map();
  let depth = 0;
  let blockStart = 0;
  let i = 0;
  const split = (at2) => {
    pushTrimmed(out, src, blockStart, at2);
    blockStart = at2;
  };
  while (i < src.length) {
    if (src[i] !== "<") {
      i += 1;
      continue;
    }
    if (src.startsWith("<!--", i)) {
      const e = src.indexOf("-->", i + "<!--".length);
      i = e < 0 ? src.length : e + "-->".length;
      continue;
    }
    const tag2 = readTag(src, i);
    if (tag2 === void 0) {
      i += 1;
      continue;
    }
    i = tag2.end;
    if (tag2.close) {
      const n = open.get(tag2.name) ?? 0;
      if (n === 0) continue;
      open.set(tag2.name, n - 1);
      depth -= 1;
      if (depth === 0) split(i);
      continue;
    }
    if (tag2.selfClose || VOID_TAGS.has(tag2.name)) continue;
    if (RAW_TAGS.has(tag2.name)) {
      i = rawEnd(src, i, tag2.name);
      if (depth === 0) split(i);
      continue;
    }
    open.set(tag2.name, (open.get(tag2.name) ?? 0) + 1);
    depth += 1;
  }
  pushTrimmed(out, src, blockStart, src.length);
  return out;
}
function isLetter2(c) {
  return c >= "a" && c <= "z" || c >= "A" && c <= "Z";
}
function isNameChar(c) {
  return isLetter2(c) || c >= "0" && c <= "9" || c === "-" || c === ":";
}
function readTag(src, i) {
  let j = i + 1;
  const close = src[j] === "/";
  if (close) j += 1;
  if (j >= src.length || !isLetter2(src[j])) return void 0;
  const nameStart = j;
  while (j < src.length && isNameChar(src[j])) j += 1;
  const name = src.slice(nameStart, j).toLowerCase();
  let quote = "";
  while (j < src.length) {
    const c = src[j];
    if (quote !== "") {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === ">") {
      break;
    }
    j += 1;
  }
  if (j >= src.length) return void 0;
  return { name, close, selfClose: src[j - 1] === "/", end: j + 1 };
}
function rawEnd(src, from, name) {
  let k = src.indexOf("</", from);
  while (k >= 0) {
    const after = k + "</".length + name.length;
    const named = src.slice(k + "</".length, after).toLowerCase() === name;
    if (named && (after >= src.length || !isNameChar(src[after]))) {
      const gt = src.indexOf(">", after);
      return gt < 0 ? src.length : gt + 1;
    }
    k = src.indexOf("</", k + "</".length);
  }
  return src.length;
}
function isSpace(c) {
  return c === " " || c === "\n" || c === "	" || c === "\f" || c === "\r";
}
function pushTrimmed(out, src, start, end) {
  let s = start;
  let e = end;
  while (s < e && isSpace(src[s])) s += 1;
  while (e > s && isSpace(src[e - 1])) e -= 1;
  if (s < e) out.push({ start: s, end: e });
}
function utf8Bytes(s) {
  return Buffer.byteLength(s, "utf8");
}
function cutPoint(src, start, end, scratch) {
  let limit = Math.min(end, start + scratch.length);
  if (limit < end && [...src.slice(limit - 1, limit + 1)].length === 1) limit -= 1;
  const r = encoder.encodeInto(src.slice(start, limit), scratch);
  return { end: start + r.read, written: r.written };
}
var ASCII_END = 128;
var TOKEN_SIDE_MAX = 128;
function wordChar(code) {
  if (code >= ASCII_END) return true;
  return code >= 48 && code <= 57 || code >= 65 && code <= 90 || code >= 97 && code <= 122 || code === 95;
}
function tokenAcross(src, at2, lo, hi) {
  if (at2 <= lo || at2 >= hi || !wordChar(src.charCodeAt(at2 - 1)) || !wordChar(src.charCodeAt(at2))) return void 0;
  let a = at2;
  while (a > lo && at2 - a < TOKEN_SIDE_MAX && wordChar(src.charCodeAt(a - 1))) a -= 1;
  let b = at2;
  while (b < hi && b - at2 < TOKEN_SIDE_MAX && wordChar(src.charCodeAt(b))) b += 1;
  return src.slice(a, b);
}
function merge(src, blocks, join10, cap, lineCut) {
  const out = [];
  const scratch = new Uint8Array(cap);
  let wide;
  let cur;
  let curBytes = 0;
  const emit = (start, end, bytes3, title) => {
    out.push(title === void 0 ? { ord: out.length, text: src.slice(start, end), bytes: bytes3 } : { ord: out.length, text: src.slice(start, end), bytes: bytes3, title });
  };
  for (const b of blocks) {
    if (cur !== void 0 && !join10) {
      emit(cur.start, cur.end, curBytes);
      cur = void 0;
    }
    if (cur !== void 0) {
      const add = utf8Bytes(src.slice(cur.end, b.end));
      if (curBytes + add <= cap) {
        cur.end = b.end;
        curBytes += add;
        continue;
      }
      emit(cur.start, cur.end, curBytes);
      cur = void 0;
    }
    let start = b.start;
    let bytes3 = utf8Bytes(src.slice(b.start, b.end));
    while (bytes3 > cap) {
      const cut = cutPoint(src, start, b.end, scratch);
      const nl = lineCut ? src.lastIndexOf("\n", cut.end - 1) : -1;
      if (nl > start) {
        const w = utf8Bytes(src.slice(start, nl + 1));
        emit(start, nl + 1, w);
        start = nl + 1;
        bytes3 -= w;
        continue;
      }
      if (lineCut) {
        const eol = src.indexOf("\n", start);
        const lineEnd = eol < 0 || eol >= b.end ? b.end : eol + 1;
        const w = utf8Bytes(src.slice(start, lineEnd));
        if (w <= MAX_CHUNK_BYTES) {
          emit(start, lineEnd, w);
          start = lineEnd;
          bytes3 -= w;
          continue;
        }
        wide ??= new Uint8Array(MAX_CHUNK_BYTES);
        const big = cutPoint(src, start, lineEnd, wide);
        emit(start, big.end, big.written, tokenAcross(src, big.end, start, lineEnd));
        start = big.end;
        bytes3 -= big.written;
        continue;
      }
      emit(start, cut.end, cut.written, tokenAcross(src, cut.end, start, b.end));
      start = cut.end;
      bytes3 -= cut.written;
    }
    if (start >= b.end) continue;
    cur = { start, end: b.end };
    curBytes = bytes3;
  }
  if (cur !== void 0) emit(cur.start, cur.end, curBytes);
  return out;
}

// src/core/index/text.ts
function storeText(db, project, sessionId, sourceKind, label, text, kind, chunks = chunkText(text, kind)) {
  const sourceId = ftsInsert(db, {
    projectKey: project.projectKey,
    sessionId,
    worktree: project.worktree,
    agent: project.agent,
    kind: sourceKind,
    label,
    bytes: Buffer.byteLength(text, "utf8"),
    chunkCount: chunks.length,
    createdAt: Date.now()
  }, chunks);
  return { sourceId, chunks: chunks.length };
}
function indexText(db, ctx, sessionId, source, text, kind, chunks) {
  return storeText(db, ctx, sessionId, "content", source, text, kind, chunks);
}

// src/core/tools/run-wrapper.ts
var SHELL = "shell";
var BASH2 = "Bash";
function exit(code, out, err) {
  return new Promise(() => {
    process.stderr.write(err, () => process.stdout.write(out, () => process.exit(code)));
  });
}
function decode11(b64) {
  return Buffer.from(b64, "base64").toString("utf8");
}
function denyRules(b64) {
  let parsed;
  try {
    parsed = JSON.parse(decode11(b64));
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || !parsed.every((r) => typeof r === "string")) return null;
  return parsed;
}
function userPolicyDeny(reason) {
  const prefix = getAdapter(RUN_WRAPPER_AGENT).toolNamePrefix;
  return reason.startsWith(USER_DENY_REASON_PREFIX) || reason === prefixToolNames(POLICY_UNREADABLE_LINE, prefix) || reason === prefixToolNames(PARSE_ERROR_DENY_LINE, prefix);
}
function projectOf(argv, cwd) {
  return resolveProject(RUN_WRAPPER_AGENT, { env: { CLAUDE_PROJECT_DIR: cwd }, argv, cwd });
}
function sourceLabel(command) {
  const nl = command.indexOf("\n");
  const first = nl < 0 ? command : command.slice(0, nl);
  return Array.from(RUN_LABEL_PREFIX + first).slice(0, SOURCE_LABEL_MAX_CHARS).join("");
}
function moreLine2(bundleDir, sourceId, terms) {
  return RUN_MORE_PREFIX + shellWord(join9(bundleDir, SEARCH_WRAPPER_FILE)) + " " + sourceId + " " + shellWord(terms);
}
function bytes2(s) {
  return Buffer.byteLength(s, "utf8");
}
var CANCEL_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];
var SIGNAL_EXIT_BASE = 128;
function cancelOnSignal() {
  const ac = new AbortController();
  let code;
  for (const sig of CANCEL_SIGNALS) {
    process.on(sig, () => {
      if (code !== void 0) process.exit(code);
      code = SIGNAL_EXIT_BASE + osConstants.signals[sig];
      ac.abort();
    });
  }
  return { signal: ac.signal, code: () => code };
}
function askRule(ev, row, project, ask) {
  if (ask.length === 0) return null;
  const tool = ev.tool;
  const asked = decide({ ...ev, tool: { ...tool, name: "ctx_execute", canonicalName: "ctx_execute", input: { language: SHELL, code: String(tool.input.command) } } }, row, [], project, ask);
  return asked.kind === "ask" && asked.reason.startsWith(USER_ASK_REASON_PREFIX) ? asked.reason : null;
}
async function runWrapperMain(argv, env) {
  const cmdArg = argv[2];
  const rulesArg = argv[3];
  if (cmdArg === void 0 || cmdArg === "" || rulesArg === void 0) return exit(RUN_FAIL_EXIT, "", RUN_USAGE_LINE + "\n");
  const command = decode11(cmdArg);
  const rules = denyRules(rulesArg);
  if (rules === null) return exit(RUN_FAIL_EXIT, "", RUN_USAGE_LINE + "\n");
  const description = argv[4] === void 0 ? "" : decode11(argv[4]);
  const cancel = cancelOnSignal();
  const cwd = process.cwd();
  const sessionId = RUN_SESSION_PREFIX + randomUUID();
  const row = getAdapter(RUN_WRAPPER_AGENT);
  try {
    const project = projectOf(argv, cwd);
    const own2 = readUserRules(ruleDirsOf(project), RUN_WRAPPER_AGENT, env);
    if (own2 !== null && own2.closed === true || own2 === null && env[REQUIRE_SECURITY_ENV] === "1") {
      return exit(RUN_FAIL_EXIT, "", prefixToolNames(POLICY_UNREADABLE_LINE, row.toolNamePrefix) + "\n");
    }
    const ev = {
      event: "PreToolUse",
      agent: RUN_WRAPPER_AGENT,
      sessionId,
      cwd,
      tool: { name: BASH2, canonicalName: BASH2, input: { command, description } }
    };
    const d = decide(ev, row, own2 === null ? rules : [...rules, ...own2.deny], project);
    if (d.kind === "deny" && userPolicyDeny(d.reason)) return exit(RUN_FAIL_EXIT, "", d.reason + "\n");
    const ask = own2 === null ? null : askRule(ev, row, project, own2.ask);
    if (ask !== null && !takeAskGrant(project.projectDir, RUN_GRANT_KEY + command, BASH2)) return exit(RUN_FAIL_EXIT, "", ask + USER_ASK_REFUSED_SUFFIX + "\n");
    const runtime = findRuntime(SHELL);
    if (runtime === null) throw noRuntimeError(SHELL);
    const r = await runProcess([runtime, "-c", command], {
      cwd,
      env: buildChildEnv(env, { ...PLAIN_OUTPUT_ENV }),
      signal: cancel.signal,
      timeoutMs: EXEC_TIMEOUT_MS
    });
    if (r.killed === "timeout") return exit(RUN_TIMEOUT_EXIT, new CtxError("TIMEOUT", { ms: EXEC_TIMEOUT_MS }).toLine() + "\n", "");
    if (r.killed === "output") return exit(RUN_FAIL_EXIT, new CtxError("OUTPUT_TOO_LARGE", { bytes: COLLECT_MAX_BYTES }).toLine() + "\n", "");
    const exitCode = r.killed === "cancel" ? cancel.code() ?? null : r.exitCode;
    if (exitCode === null) throw new CtxError("SPAWN_FAILED", { detail: runtime + " gave no exit code in " + cwd });
    const combined = r.stdout.toString("utf8") + (exitCode !== 0 ? r.stderr.toString("utf8") : "");
    const head2 = "exit " + exitCode + " \xB7 " + bytes2(combined) + " B";
    const db = await openDb(project, { inCall: true });
    let text;
    try {
      const { sourceId } = indexText(db, project, sessionId, sourceLabel(command), combined, "text");
      const more = moreLine2(dirname4(argv[1] ?? ""), sourceId, description);
      const picked = selectChunks(db, sourceId, description, OUTPUT_CAP - bytes2(head2) - bytes2(more) - 2);
      text = head2 + "\n" + picked.text + (picked.more === null ? "" : "\n" + more);
    } finally {
      closeDb(db);
    }
    return exit(exitCode, capBytes(text, OUTPUT_CAP).text + "\n", "");
  } catch (err) {
    if (err instanceof CtxError) return exit(RUN_FAIL_EXIT, "", err.toLine() + "\n");
    throw err;
  }
}
async function searchWrapperMain(argv, _env) {
  const raw = argv[2] ?? "";
  const id = raw.startsWith(SOURCE_ID_PREFIX) ? parseSourceHandle(raw) ?? -1 : Number(raw);
  const terms = argv[3] ?? "";
  const dir = argv[4] ?? "";
  const offset = Number(argv[5] ?? "0");
  if (raw === "" || !Number.isSafeInteger(id) || id < 0 || !Number.isSafeInteger(offset) || offset < 0) {
    return exit(RUN_FAIL_EXIT, "", SEARCH_USAGE_LINE + "\n");
  }
  try {
    const projectDir = dir !== "" ? dir : process.cwd();
    const db = await openDb(projectOf(argv, projectDir), { inCall: true });
    let text;
    try {
      const searchPath = join9(dirname4(argv[1] ?? ""), SEARCH_WRAPPER_FILE);
      const ordered = terms.trim() === "" ? orderedPage(db, id, offset, (end) => "More: " + SEARCH_TWIN_CALL(searchPath, sourceHandle(id), "", projectDir) + " " + end) : null;
      text = ordered ?? selectChunks(db, id, terms, OUTPUT_CAP).text;
    } finally {
      closeDb(db);
    }
    return exit(0, capBytes(text, OUTPUT_CAP).text + "\n", "");
  } catch (err) {
    if (err instanceof CtxError) return exit(RUN_FAIL_EXIT, "", err.toLine() + "\n");
    throw err;
  }
}
function orderedPage(db, id, offset, moreOf) {
  const row = db.raw.prepare("SELECT session_id, label FROM sources WHERE id = ?").get(id);
  if (row === void 0) return null;
  const buf = Buffer.from(sourceText(db, id), "utf8");
  const total = buf.length;
  if (total === 0) return null;
  const name = isLongLabel(row.label) ? shownLabel(row.label, id) : JSON.stringify(row.label);
  const start = pageStart(buf, offset);
  if (start >= total) return "No more text past offset " + start + " in source " + name + " (" + total + " B).";
  const headOf = (end2) => "Source " + name + " in order, bytes " + start + "-" + end2 + " of " + total + ":";
  const end = pageEnd(buf, start, OUTPUT_CAP - 1, bytes2(headOf(total)), bytes2(moreOf(total)));
  const key = end * 2 >= total ? betKeyOfSource(db, row.session_id, row.label, sourceHandle(id)) : null;
  if (key !== null && !isLostBet(db, row.session_id, key)) markLostBet(db, row.session_id, key, "ordered-read", sourceHandle(id));
  return headOf(end) + "\n" + buf.subarray(start, end).toString("utf8") + (end < total ? "\n" + moreOf(end) : "");
}

// src/entries/run.ts
var main = basename3(process.argv[1] ?? "") === SEARCH_WRAPPER_FILE ? searchWrapperMain : runWrapperMain;
void main(process.argv, process.env);
