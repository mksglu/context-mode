// impl/08 §6 (module enforcement): decide(ev, row, userDeny) -> Decision for PreToolUse only.
// Rule order (T-ROUTE, DECISIONS-r9 V6): user deny, WebFetch, curl/http/build (rows with no replace and subagent
// calls only, D-M7-RR-1), Read and shell dump. No hints (D-M7-RR-2). ADR-0008, DECISIONS-r8 (Read deny), DECISIONS-r9 E1-E5. DEVIATIONS D-M3-E4-1..10. No regex, nothing cut.
// Never returns "replace" (PostToolUse only). Subagent case B/C is applied by hooks/dispatch.ts (D-M3-E4-1).
// D-CI-PERF-3: node:fs through getBuiltinModule; a static ESM import of node:fs also loads fs/promises, readline and streams.
const { statSync } = process.getBuiltinModule("node:fs") as typeof import("node:fs");
import { join, resolve } from "node:path";
import {
  AGENT_FILE_EXT, BUILD_COMMANDS, CURL_COMMANDS, CURL_DUMP_HEADER_FLAG, CURL_SILENT_FLAGS, CURL_VERBOSE_FLAGS,
  DENY_EXEC_TOOL, DENY_INTENT_DEFAULT, DENY_PREFIX, DENY_RUN_HERE_LINE, DENY_TOOL_LABEL, DENY_WEBFETCH_JOIN,
  DENY_WEBFETCH_TOOLS, DENY_WHAT, DENY_WHAT_SUFFIX, DUMP_BYTE_FLAGS, DUMP_COUNT_COMMANDS, DUMP_COUNT_FLAGS, FETCH_CALL, FETCH_QUOTES,
  HTTP_SCHEME, INLINE_HTTP_CALLS, JQ_COMMAND, JQ_WHITELIST, NEVER_DENY_HOSTS,
  OUTPUT_CAP, PARSE_ERROR_DENY_LINE, PATH_RANGE_AGENT, prefixToolNames, POLICY_UNREADABLE_LINE, POLICY_UNREADABLE_WARNING,
  READ_PATH_KEYS, READ_PATH_LIST_KEY, REQUIRE_SECURITY_ENV, RUN_WRAPPER_FILE, RUN_WRAPPER_MIN_ARGS, RUN_WRAPPER_NODE, SED_COMMAND, SED_QUIET_FLAGS, SHELL_DUMP_COMMANDS, SHELL_FAMILY,
  USER_ASK_REASON_PREFIX, USER_DENY_REASON_PREFIX,
} from "../contracts/constants.ts";
import type { AgentId } from "../contracts/agents.ts";
import type { AdapterRow, CanonicalHookEvent, Decision, DenyKind, SimpleCommand, ProjectContext } from "../contracts/types.ts";
import { dumpRunsThenReplaces, hasReplace } from "../../adapters/table.ts";
import { baseName, parseShell, toolName } from "./parse.ts";
import { psDumpFiles } from "./powershell.ts";
import { isScriptCall, isSubagentCall } from "./subagent.ts";
import { unwrap } from "./unwrap.ts";
import { codeTextHit, denyPatternFromAny, matchesAnyDenyPattern, readRuleHit, webFetchRuleHit } from "./user-deny.ts";
import { READ_DENY_MESSAGE, READ_DENY_PATH_RANGE_MESSAGE, READ_DENY_RANGE_MESSAGE } from "./read-deny.ts";
import { isOwnFile } from "./own-file.ts";
import { dequote, isAssignment, lex, substitutions } from "./lexer.ts";
import { homeDirOf } from "../project/config-dir.ts";
import { isInsideAny } from "../project/contain.ts";
import { isMediaRead } from "./read-media.ts";

// Canonical tool names (impl/01 §2) and input field values; names, not tunable values.
const BASH = "Bash";
const READ = "Read";
const WEBFETCH = "WebFetch";
const CTX_EXECUTE = "ctx_execute";
const CTX_BATCH = "ctx_batch";
const CTX_INDEX = "ctx_index";
const SHELL_LANGUAGE = "shell";
const FLAG_ON = "1";
const OPT = "-";
const LONG_OPT = "--";
const OPT_VALUE = "=";
const HOST_SEP = ".";
const SED_RANGE_SEP = ",";
const SED_PRINT = "p";
const SED_SCRIPT_FLAGS: readonly string[] = ["-e", "--expression"];
const EXE_SUFFIX = ".exe";
const COMMAND_STARTS = ";&|(`\n\r"; // a command can start after these (parse-error "could match", D-M3-E4-8)
// D-SEC-SHELL-1: PowerShell runtimes (its rules read PowerShell code), shell variable forms, base64url extra chars.
const POWERSHELL = "PowerShell";
const POWERSHELL_NAMES: readonly string[] = ["powershell", "pwsh"];
const VAR_MARK = "$";
const VAR_OPEN = "${";
const VAR_CLOSE = "}";
const VAR_DEFAULT_OPS: readonly string[] = [":-", "-", ":=", "="];
const BASE64_EXTRA = "-_=+/";
// D-1470-CODE-TEXT-1: interpreters whose flag takes inline code as the next word (`python3 -c CODE`, `node -e CODE`).
// Names, not tunable values. A name that starts with "python" (python3.12) uses the python flags.
const PYTHON = "python";
const NODE_EVAL: readonly string[] = ["-e", "--eval", "-p", "--print"];
const PS_COMMAND: readonly string[] = ["-c", "-C", "-command", "-Command"];
const INLINE_CODE_FLAGS: ReadonlyMap<string, readonly string[]> = new Map([
  [PYTHON, ["-c"]], ["py", ["-c"]], ["node", NODE_EVAL], ["bun", NODE_EVAL],
  ["ruby", ["-e"]], ["perl", ["-e", "-E"]], ["php", ["-r"]], ["pwsh", PS_COMMAND], ["powershell", PS_COMMAND],
]);

const ALLOW: Decision = Object.freeze({ kind: "allow" }) as Decision;
const deny = (reason: string): Decision => ({ kind: "deny", reason });
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const present = (v: unknown): boolean => v !== undefined && v !== null;
const has = (list: readonly string[], v: string): boolean => list.includes(v);

/** impl/08 §6.1. `userDeny === null`: a present policy file could not be read (DECISIONS-r9 E2). */
/** D-R48-DENY-ROUTE-1: the folders ctx_execute(file=) may read. `containmentRoot` is read only for a path outside
 *  `worktree` (on a ProjectContext it is a lazy getter that spawns git), so a PreToolUse call spawns nothing. */
export type DenyRoot = string | Pick<ProjectContext, "worktree" | "containmentRoot" | "containmentRoots" | "startDir">;

/** `root`: the project of this call (D-R48-DENY-ROUTE-1); defaults to ev.cwd. */
export function decide(ev: CanonicalHookEvent, row: AdapterRow, userDeny: string[] | null, root: DenyRoot = ev.cwd, userAsk: string[] = []): Decision {
  const tool = ev.tool;
  if (tool === undefined) return ALLOW; // a PreToolUse with no tool is a dispatch bug (§6.1 input)
  const canonical = tool.canonicalName;
  const input = tool.input;

  // step 3: user deny, always first, for every canonical name.
  let rules: string[];
  if (userDeny === null) {
    if (process.env[REQUIRE_SECURITY_ENV] === FLAG_ON) return deny(prefixToolNames(POLICY_UNREADABLE_LINE, row.toolNamePrefix));
    process.stderr.write(POLICY_UNREADABLE_WARNING + "\n");
    rules = [];
  } else rules = userDeny;
  const hit = userDenyHit(canonical, input, ev.cwd, rules, root);
  if (hit !== null) return deny(USER_DENY_REASON_PREFIX + hit);
  // D-1465-CC-ASK-1: ask rules after deny, same matcher; our tools only (the host asks for its own tools).
  // D-SEC-READ-RULES-1: ctx_index(path) too.
  // D-SEC-SHELL-1 (M5): and the command a Bash run.mjs call carries (the host asks only about the run.mjs line).
  if (canonical === CTX_EXECUTE || canonical === CTX_BATCH || canonical === CTX_INDEX || (canonical === BASH && runWrapperCommand(str(input.command) ?? "") !== null)) {
    const askHit = userDenyHit(canonical, input, ev.cwd, userAsk, root);
    if (askHit !== null) return { kind: "ask", reason: USER_ASK_REASON_PREFIX + askHit };
  }

  if (canonical === WEBFETCH) return webFetch(input, row); // step 4
  if (canonical === BASH) return bash(ev, row, input, rules, root); // steps 5, 6a
  if (canonical === READ) return read(ev, row, input, root); // step 6
  // Steps 5d, 7, 8 (Bash/PowerShell/Read/Grep/other-MCP hints) are retired: D-M7-RR-2, DECISIONS-r10 (2).
  return ALLOW; // step 9
}

/**
 * impl/08 §6.2, ADR-0008 "Deny message". `match` is the original command (or URL), never rewritten.
 * B1: WebFetch names the v2 tools `ctx_index`, then `ctx_search`; its last line is ctx_index input (D-M3-E4-3).
 */
export function denyMessage(kind: DenyKind, match: string, row: AdapterRow, intent?: string): string {
  const web = kind === "webfetch";
  const tool = web
    ? DENY_WEBFETCH_TOOLS.map((t) => row.toolNamePrefix + t).join(DENY_WEBFETCH_JOIN)
    : row.toolNamePrefix + DENY_EXEC_TOOL;
  const call = web
    ? JSON.stringify({ url: match })
    : JSON.stringify({ language: SHELL_LANGUAGE, code: match, intent: intent ?? DENY_INTENT_DEFAULT });
  return [DENY_PREFIX + DENY_WHAT[kind] + DENY_WHAT_SUFFIX, DENY_RUN_HERE_LINE, DENY_TOOL_LABEL + tool, call].join("\n");
}

// ---------- step 3: user deny (Q5, V17; D-M3-E4-2) ----------

function readPath(input: Record<string, unknown>): string | undefined {
  for (const k of READ_PATH_KEYS) {
    const p = str(input[k]);
    if (p !== undefined && p !== "") return p;
  }
  return undefined;
}

/** Every file a Read names: the single path, plus the OpenCode 2 `filePaths` list (D-R44-OC-READ-1). */
function readPaths(input: Record<string, unknown>): string[] {
  const one = readPath(input);
  const many = Array.isArray(input[READ_PATH_LIST_KEY]) ? (input[READ_PATH_LIST_KEY] as unknown[]).filter((p): p is string => typeof p === "string" && p !== "") : [];
  return one === undefined ? many : [one, ...many];
}

/** The worktree of a deny root: the dir the tools resolve a relative `path` / `file` from (D-SEC-READ-MATCH-1, M3). */
function worktreeOf(root: DenyRoot): string {
  return typeof root === "string" ? root : root.worktree;
}

/** D-SEC-READ-MATCH-1: the dirs a relative Read rule is read from: the hook's cwd, the folder the session started in and
 *  the worktree (the tools resolve from the worktree, so the hook reads both). */
function ruleBases(cwd: string, root: DenyRoot): string[] {
  const out = [cwd];
  const wt = worktreeOf(root);
  if (!out.includes(wt)) out.push(wt);
  const start = typeof root === "string" ? undefined : root.startDir;
  if (start !== undefined && !out.includes(start)) out.push(start);
  return out;
}

/**
 * The first user rule of `rules` this call matches, or null. A native Read resolves its path from the hook's cwd, as the
 * host does; ctx_execute(file) and ctx_index(path) from the worktree, as the tools do (D-SEC-READ-MATCH-1, M3). Every
 * Read check follows links (readRuleHit, S0).
 */
export function userDenyHit(canonical: string, input: Record<string, unknown>, cwd: string, rules: string[], root: DenyRoot = cwd): string | null {
  if (rules.length === 0) return null;
  const bases = ruleBases(cwd, root);
  const readRule = (p: string, from: string): string | null => readRuleHit(resolve(from, p), rules, { projectDirs: bases });
  if (canonical === BASH) {
    const cmd = str(input.command);
    if (cmd === undefined) return null;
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
    const byFile = file === undefined || file === "" ? null : readRule(file, worktreeOf(root));
    if (byFile !== null) return byFile;
    const code = str(input.code);
    if (code === undefined) return null;
    // D-1433-DENY-CODE-1, D-1470-CODE-TEXT-1: a non-shell language gets the Bash rules on its code text, a command at
    // any word start (the call text, not an OS sandbox). D-SEC-SHELL-1 (L6): PowerShell code also gets the PowerShell rules.
    if (isShellLanguage(input.language)) return shellHit(code, rules);
    return (isPowerShellLanguage(input.language) ? codeTextHit(code, rules, POWERSHELL) : null) ?? codeTextHit(code, rules);
  }
  // D-SEC-READ-RULES-1 (v1 #442 parity): ctx_index(path) reads that file or folder into the store, so the Read rules
  // apply to the path; the files of a folder are checked by the tool as it walks (D-SEC-INDEX-WALK-1).
  // D-SEC-WEBFETCH-1 (H4): ctx_index(url) fetches that page, so the WebFetch rules apply to the URL (each redirect hop is
  // checked by the tool as it fetches).
  if (canonical === CTX_INDEX) {
    const url = str(input.url);
    if (url !== undefined && url !== "") return webFetchRuleHit(url, rules);
    const path = str(input.path);
    return path === undefined || path === "" ? null : readRule(path, worktreeOf(root));
  }
  if (canonical === CTX_BATCH && Array.isArray(input.commands)) {
    for (const c of input.commands) {
      const h = typeof c === "string" ? shellHit(c, rules) : null;
      if (h !== null) return h;
    }
  }
  return null;
}

/** D-DENY-SHELL-LANG-1: "shell" or a shell of the `-c` family, by base name (any case, ".exe" or a path allowed). */
export function isShellLanguage(language: unknown): boolean {
  if (typeof language !== "string") return false;
  let name = language.toLowerCase();
  const slash = Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\"));
  if (slash >= 0) name = name.slice(slash + 1);
  if (name.endsWith(EXE_SUFFIX)) name = name.slice(0, name.length - EXE_SUFFIX.length);
  return name === SHELL_LANGUAGE || has(SHELL_FAMILY, name);
}

/** D-SEC-SHELL-1 (L6): the PowerShell runtimes, by base name (any case, ".exe" or a path allowed). */
function isPowerShellLanguage(language: unknown): boolean {
  if (typeof language !== "string") return false;
  let name = language.toLowerCase();
  const slash = Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\"));
  if (slash >= 0) name = name.slice(slash + 1);
  if (name.endsWith(EXE_SUFFIX)) name = name.slice(0, name.length - EXE_SUFFIX.length);
  return has(POWERSHELL_NAMES, name);
}

/**
 * D-DENY-SEGMENTS-1: ctx_execute shell code and each ctx_batch command get the Bash checks: the whole text, then
 * every unwrapped segment (step 5a); on a parse error, a rule that could match from any command start (Q4).
 */
function shellHit(cmd: string, rules: string[]): string | null {
  const whole = matchesAnyDenyPattern(cmd, rules);
  if (whole !== null) return whole;
  const parsed = parseShell(cmd);
  if (!parsed.ok) return couldMatchRule(cmd, rules);
  return commandsHit(cmd, unwrap(parsed.commands), rules, true);
}

/**
 * The first Bash rule any of these unwrapped commands of `cmd` matches: each segment and wrapper level (segmentHit),
 * inline interpreter code (`inline`), a command named by a variable the same text sets, and, when a shell or interpreter
 * reads its script from stdin, every command written in the text (D-SEC-SHELL-1, M2: a pipe, heredoc or here-string).
 */
function commandsHit(cmd: string, cmds: SimpleCommand[], rules: string[], inline: boolean): string | null {
  if (rules.length === 0) return null;
  let vars: Map<string, string[]> | null = null;
  let stdin = false;
  for (const c of cmds) {
    const h = segmentHit(c, rules) ?? (inline ? inlineCodeHit(c, rules) : null);
    if (h !== null) return h;
    if (c.readsStdin === true) stdin = true;
    const v = varName(c.argv0);
    if (v === null) continue;
    vars ??= assignments(cmd);
    for (const value of [...(vars.get(v.name) ?? []), ...(v.fallback === null ? [] : [v.fallback])]) {
      const words = value.split(" ").filter((w) => w !== "");
      if (words.length === 0) continue;
      const as: SimpleCommand = { ...c, argv0: baseName(words[0]), args: [...words.slice(1), ...c.args], raw: [value, ...c.args].join(" ") };
      const vh = segmentHit(as, rules);
      if (vh !== null) return vh;
    }
  }
  return stdin ? codeTextHit(cmd, rules) : null;
}

/** `$X`, `${X}`, `${X:-word}` / `${X-word}` / `${X:=word}` as a command word: the name and the fallback word, else null. */
function varName(word: string): { name: string; fallback: string | null } | null {
  if (!word.startsWith(VAR_MARK)) return null;
  const braced = word.startsWith(VAR_OPEN);
  const body = braced ? (word.endsWith(VAR_CLOSE) ? word.slice(VAR_OPEN.length, word.length - VAR_CLOSE.length) : null) : word.slice(VAR_MARK.length);
  if (body === null || body === "") return null;
  let k = 0;
  while (k < body.length && (isVarChar(body[k]))) k++;
  if (k === 0) return null;
  const name = body.slice(0, k);
  if (k === body.length) return { name, fallback: null };
  if (!braced) return null;
  for (const op of VAR_DEFAULT_OPS) if (body.startsWith(op, k)) return { name, fallback: body.slice(k + op.length) };
  return null;
}

function isVarChar(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || (ch >= "0" && ch <= "9") || ch === "_";
}

/** Every `NAME=value` word in the shell text (bare, after export/local/declare, or a command prefix): name -> values. */
function assignments(cmd: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const t of lex(cmd)) {
    if (t.kind !== "word" || !isAssignment(t.text)) continue;
    const eq = t.text.indexOf("=");
    const name = t.text.slice(0, t.text[eq - 1] === "+" ? eq - 1 : eq);
    const list = out.get(name) ?? [];
    list.push(dequote(t.text.slice(eq + 1)));
    out.set(name, list);
  }
  return out;
}

/**
 * D-SEC-SHELL-1 (M5): the command a case-B wrapper call carries: `node <dir>/run.mjs <base64url command> ...`, the shape
 * caseB writes (hooks/dispatch.ts). null for any other command, or a word that is not base64url.
 */
export function runWrapperCommand(cmd: string): string | null {
  if (!cmd.includes(RUN_WRAPPER_FILE)) return null; // fast no: a plain Bash command skips the parse
  const parsed = parseShell(cmd);
  if (!parsed.ok) return null;
  const found: string[] = [];
  for (const c of unwrap(parsed.commands)) {
    if (toolName(c.argv0) !== RUN_WRAPPER_NODE || c.args.length < RUN_WRAPPER_MIN_ARGS) continue;
    const file = c.args[0].split("\\").join("/");
    if (baseName(file) !== RUN_WRAPPER_FILE || !isBase64Url(c.args[1])) continue;
    found.push(Buffer.from(c.args[1], "base64url").toString("utf8"));
  }
  return found.length === 0 ? null : found.join("\n");
}

function isBase64Url(word: string): boolean {
  if (word === "") return false;
  for (const ch of word) if (!isVarChar(ch) && !BASE64_EXTRA.includes(ch)) return false;
  return true;
}

/** D-1470-CODE-TEXT-1: inline interpreter code in a ctx_execute shell or ctx_batch command gets the code-text match. */
function inlineCodeHit(c: SimpleCommand, rules: string[]): string | null {
  if (rules.length === 0) return null;
  let name = c.argv0.toLowerCase();
  if (name.endsWith(EXE_SUFFIX)) name = name.slice(0, name.length - EXE_SUFFIX.length);
  const flags = INLINE_CODE_FLAGS.get(name.startsWith(PYTHON) ? PYTHON : name);
  if (flags === undefined) return null;
  for (let i = 0; i + 1 < c.args.length; i++) {
    if (!flags.includes(c.args[i])) continue;
    const h = codeTextHit(c.args[i + 1], rules);
    if (h !== null) return h;
  }
  return null;
}

/**
 * Each unwrapped command (as argv and as written) against the Bash rules: v1 checked every segment and subshell.
 * D-SEC-WRAP-1: and each wrapper level, so `Bash(sudo *)` matches `time sudo id` and `FOO=1 sudo id`.
 */
function segmentHit(c: SimpleCommand, rules: string[]): string | null {
  if (rules.length === 0) return null;
  const hit = matchesAnyDenyPattern([c.argv0, ...c.args].join(" "), rules) ?? matchesAnyDenyPattern(c.raw, rules);
  if (hit !== null || c.wrapperLevels === undefined) return hit;
  for (const level of c.wrapperLevels) {
    const h = matchesAnyDenyPattern(level, rules);
    if (h !== null) return h;
  }
  return null;
}

/**
 * Q4 on a ParseError: the first Bash rule that could match a command starting anywhere in the raw text (D-M3-E4-8).
 * A start is offset 0 or after a COMMAND_STARTS char, past leading whitespace. D-DENY-LINEAR-1: one matcher pass
 * per rule over all starts (it was one pass per start, quadratic on a long line).
 */
function couldMatchRule(text: string, rules: string[]): string | null {
  if (rules.length === 0) return null;
  const from = new Uint8Array(text.length + 1);
  let pending = false;
  for (let k = 0; k <= text.length; k++) {
    if (k === 0 || COMMAND_STARTS.includes(text.charAt(k - 1))) pending = true;
    if (pending && (k === text.length || text.charAt(k).trim() !== "")) {
      from[k] = 1;
      pending = false;
    }
  }
  return denyPatternFromAny(text, rules, from);
}

function couldMatch(text: string, rules: string[]): boolean {
  return couldMatchRule(text, rules) !== null;
}

// ---------- step 4: WebFetch ----------

function neverDenied(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return NEVER_DENY_HOSTS.some((h) => host === h || host.endsWith(HOST_SEP + h));
}

function webFetch(input: Record<string, unknown>, row: AdapterRow): Decision {
  const url = str(input.url) ?? "";
  return neverDenied(url) ? ALLOW : deny(denyMessage("webfetch", url, row));
}

// ---------- step 5: Bash ----------

function bash(ev: CanonicalHookEvent, row: AdapterRow, input: Record<string, unknown>, rules: string[], root: DenyRoot): Decision {
  const cmd = str(input.command) ?? "";
  const parsed = parseShell(cmd);
  if (!parsed.ok) return couldMatch(cmd, rules) ? deny(prefixToolNames(PARSE_ERROR_DENY_LINE, row.toolNamePrefix)) : psShellDump(ev, cmd, row, root) ?? ALLOW; // 5b, Q4
  const cmds = unwrap(parsed.commands);
  const h = commandsHit(cmd, cmds, rules, false);
  if (h !== null) return deny(USER_DENY_REASON_PREFIX + h);
  // 5c size-guess denies: only where no post-run replace exists, or on a subagent call (ADR-0016).
  // On a replace row the main agent runs the command and PostToolUse replaces a large result (D-M7-RR-1).
  if (!hasReplace(row) || isSubagentCall(ev)) {
    for (const c of cmds) {
      const kind = denyKind(c);
      if (kind !== null) return deny(denyMessage(kind, cmd, row, str(input.description)));
    }
  }
  return shellDump(ev, cmds, row, root) ?? psShellDump(ev, cmd, row, root) ?? ALLOW; // 6a: file size known by stat, kept (D-M7-RR-1)
}

/** 5c, in the §6.1 order: curl/wget, inline HTTP, build tool. */
function denyKind(c: SimpleCommand): DenyKind | null {
  const name = toolName(c.argv0); // D-1647-WIN-LAUNCHER-1
  if (has(CURL_COMMANDS, name) && bodyReachesOutput(name as "curl" | "wget", c)) return "curl";
  if (inlineHttp(c.raw)) return "http";
  if (has(BUILD_COMMANDS, name)) return "build";
  return null;
}

/** Body to a file is allowed only when silent and not verbose (#166, v1 routing.mjs:745-765). */
function bodyReachesOutput(name: "curl" | "wget", c: SimpleCommand): boolean {
  if (c.redirectsToFile) return !quiet(name, c.args);
  return !c.endsInBoundedSink;
}

function quiet(name: "curl" | "wget", args: readonly string[]): boolean {
  const flag = CURL_SILENT_FLAGS[name];
  let silent = false;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === LONG_OPT) break;
    if (has(CURL_VERBOSE_FLAGS, a)) return false;
    if (a === CURL_DUMP_HEADER_FLAG && args[k + 1] === OPT) return false;
    if (a === flag.long || (a.startsWith(OPT) && !a.startsWith(LONG_OPT) && a.includes(flag.short, OPT.length))) silent = true;
  }
  return silent;
}

/** `fetch(` + quote + `http`, or a requests./http. call, in this command's own text (heredoc bodies are not in raw). */
function inlineHttp(raw: string): boolean {
  const low = raw.toLowerCase();
  for (const call of INLINE_HTTP_CALLS) if (low.includes(call)) return true;
  for (let i = low.indexOf(FETCH_CALL); i >= 0; i = low.indexOf(FETCH_CALL, i + 1)) {
    const q = low.charAt(i + FETCH_CALL.length);
    if (q !== "" && FETCH_QUOTES.includes(q) && low.startsWith(HTTP_SCHEME, i + FETCH_CALL.length + q.length)) return true;
  }
  return false;
}

// ---------- steps 6, 6a: Read and one-file shell dumps (DECISIONS-r8 VR) ----------

const CD_COMMAND = "cd";

function fileSize(abs: string): number {
  try {
    const st = statSync(abs);
    return st.isFile() ? st.size : -1;
  } catch {
    return -1;
  }
}

/** D-R48-OWN-FILE-1 (#1326): the agent's own skill and rule files pass whole. D-R48-DENY-ROUTE-1 (#1326): the deny names
 *  ctx_execute(file=) only for a path ctx_execute can open (inside `root`); any other path gets the ranged-read route. */
function bigDeny(ev: CanonicalHookEvent, row: AdapterRow, cwd: string, p: string, size: number, root: DenyRoot): Decision | null {
  const abs = resolve(cwd, p);
  if (size <= OUTPUT_CAP || isOwnFile(ev.agent, cwd, p)) return null;
  if (executeCanOpen(root, abs)) return deny(READ_DENY_MESSAGE(abs, size, row.toolNamePrefix));
  // #1620 D-1620-OMP-RANGE-HINT-1: OMP's read has no offset or limit; the range goes in the path.
  return deny(ev.agent === PATH_RANGE_AGENT ? READ_DENY_PATH_RANGE_MESSAGE(abs, size) : READ_DENY_RANGE_MESSAGE(abs, size));
}

/** True when ctx_execute(file=abs) passes its containment check. A failed git lookup counts as outside: the ranged
 *  route works for every path. */
function executeCanOpen(root: DenyRoot, abs: string): boolean {
  if (typeof root === "string") return isInsideAny([root], abs);
  if (isInsideAny([root.worktree], abs)) return true;
  try {
    return isInsideAny(root.containmentRoots ?? [root.containmentRoot], abs); // D-SEC-CONTAIN-1: every registered worktree
  } catch {
    return false;
  }
}

function read(ev: CanonicalHookEvent, row: AdapterRow, input: Record<string, unknown>, root: DenyRoot): Decision {
  // D-1471-SCRIPT-CALL-2 (#1418, #1471): a Code Mode script's Read returns to the script, so its size costs no model context.
  if (!present(input.offset) && !present(input.limit) && !isScriptCall(ev)) {
    for (const p of readPaths(input)) {
      const abs = resolve(ev.cwd, p);
      const size = fileSize(abs);
      // D-R47-READ-MEDIA-1 (#1321, #1324): an image or PDF the host shows as a block costs no text bytes.
      if (size > OUTPUT_CAP && !isMediaRead(ev.agent, abs)) {
        const d = bigDeny(ev, row, ev.cwd, p, size, root);
        if (d !== null) return d;
      }
    }
  }
  return ALLOW; // ranged Read is never denied; no Read hint (D-M7-RR-2)
}

/** 6a: null = not a dump, ALLOW = bounded dump, deny = unbounded dump over the cap. Skipped only on a row with a
 *  Read tool where the dump runs and PostToolUse replaces it (D-HA-QWEN-DUMP-1, D-HA-GEMINI-DUMP-1). */
function shellDump(ev: CanonicalHookEvent, cmds: SimpleCommand[], row: AdapterRow, root: DenyRoot): Decision | null {
  if (row.nativeTools.read !== undefined && row.nativeTools.read.length > 0 && dumpRunsThenReplaces(row)) return null;
  // D-CDX-CAT-1: every command whose stdout reaches the tool result is checked, also inside a chain (`cd x && cat f`).
  let dir = ev.cwd;
  let verdict: Decision | null = null;
  for (const c of cmds) {
    const name = c.argv0.toLowerCase();
    if (name === CD_COMMAND && c.args.length === 1 && c.insideConstruct === undefined) dir = resolve(dir, c.args[0]);
    if (c.redirectsToFile || c.endsInBoundedSink || c.pipesOut === true || c.insideConstruct !== undefined) continue;
    if (!has(SHELL_DUMP_COMMANDS, name)) continue;
    const d = dumpTarget(name, c.args);
    if (d === null) continue;
    if (d.bounded) { verdict = ALLOW; continue; }
    const abs = resolve(dir, d.file);
    const big = bigDeny(ev, row, dir, d.file, fileSize(abs), root);
    if (big !== null) return big;
  }
  return verdict;
}

const HOME_MARK = "~";
/** `~` and `~/x` as an unquoted shell word reads them: under the home dir. Any other word stays as written. */
function homeWord(word: string, env: NodeJS.ProcessEnv): string {
  if (word !== HOME_MARK && !word.startsWith(HOME_MARK + "/")) return word;
  const home = homeDirOf(env);
  return home === null ? word : join(home, word.slice(HOME_MARK.length));
}

/** D-1648-OWN-CAT-1 (#1648): the whole output of this shell command is one of the agent's own instruction files
 *  (D-R48-OWN-FILE-1): one dump command with one file (dumpTarget), only `cd <dir>` steps before it, no pipe, no file
 *  redirect, no substitution. The PostToolUse replace lets it through whole, as it does a Read of the same file. */
export function ownFileDump(agent: AgentId, cwd: string, command: string, env: NodeJS.ProcessEnv): boolean {
  // Only a Markdown file is an own file (isOwnFile): a command with no ".md" in it skips the parse (a big `npm test`).
  if (!command.toLowerCase().includes(AGENT_FILE_EXT) || substitutions(command).length > 0) return false;
  const parsed = parseShell(command);
  if (!parsed.ok) return false;
  let dir = cwd;
  let file: string | undefined;
  for (const c of unwrap(parsed.commands)) {
    if (file !== undefined || c.redirectsToFile || c.endsInBoundedSink || c.pipesOut === true || c.insideConstruct !== undefined) return false;
    const name = toolName(c.argv0);
    if (name === CD_COMMAND && c.args.length === 1) { dir = resolve(dir, homeWord(c.args[0], env)); continue; }
    if (!has(SHELL_DUMP_COMMANDS, name)) return false;
    const d = dumpTarget(name, c.args);
    if (d === null) return false;
    file = homeWord(d.file, env);
  }
  return file !== undefined && isOwnFile(agent, dir, file, env);
}

/** D-PWSH-DUMP-1: 6a for PowerShell (Codex on Windows, Copilot CLI powershell, VS Code). Its own word reader keeps
 *  `C:\\logs\\app.log` whole. Same skip rule, same deny text as shellDump. null = no unbounded dump of a large file. */
function psShellDump(ev: CanonicalHookEvent, cmd: string, row: AdapterRow, root: DenyRoot): Decision | null {
  if (row.nativeTools.read !== undefined && row.nativeTools.read.length > 0 && dumpRunsThenReplaces(row)) return null;
  for (const abs of psDumpFiles(cmd, ev.cwd)) {
    const d = bigDeny(ev, row, ev.cwd, abs, fileSize(abs), root);
    if (d !== null) return d;
  }
  return null;
}

const allDigits = (s: string): boolean => s !== "" && [...s].every((ch) => ch >= "0" && ch <= "9");

/** head/tail count in any form: -n N, -nN, -cN, --lines=N, --bytes=N, -N. Returns the words to skip and whether the count
 *  bounds the output, or null. #1517 D-1517-BYTE-COUNT-1: a byte count bounds it only as an unsigned integer <= OUTPUT_CAP
 *  (`head -c 500000`, `tail -c +1`, `head -c -1` print the whole file); a line count bounds it as before. */
function countFlag(a: string, next: string | undefined): { skip: number; bounded: boolean } | null {
  const bounds = (flag: string, n: string | undefined): boolean =>
    !has(DUMP_BYTE_FLAGS, flag) || (n !== undefined && allDigits(n) && Number(n) <= OUTPUT_CAP);
  if (has(DUMP_COUNT_FLAGS, a)) return { skip: 1, bounded: bounds(a, next) };
  for (const f of DUMP_COUNT_FLAGS) {
    const at = f.startsWith(LONG_OPT) ? f + OPT_VALUE : f;
    if (a.startsWith(at)) return { skip: 0, bounded: bounds(f, a.slice(at.length)) };
  }
  return a.startsWith(OPT) && allDigits(a.slice(OPT.length)) ? { skip: 0, bounded: true } : null;
}

/** `sed -n` script: `N,Mp` / `Np` is a range (bounded), `p` prints all, anything else is a search, not a dump. */
function sedScript(script: string): "range" | "all" | null {
  if (script === SED_PRINT) return "all";
  if (!script.endsWith(SED_PRINT)) return null;
  const body = script.slice(0, script.length - SED_PRINT.length);
  const comma = body.indexOf(SED_RANGE_SEP);
  const range = comma < 0 ? allDigits(body) : allDigits(body.slice(0, comma)) && allDigits(body.slice(comma + SED_RANGE_SEP.length));
  return range ? "range" : null;
}

/** D-M3-E4-7: exactly one file operand; the bound comes from the command's own flags. */
function dumpTarget(name: string, args: readonly string[]): { file: string; bounded: boolean } | null {
  const files: string[] = [];
  let bounded = false;
  let quietSed = false;
  let script: string | undefined;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (has(DUMP_COUNT_COMMANDS, name)) {
      const count = countFlag(a, args[k + 1]);
      if (count !== null) { bounded = count.bounded; k += count.skip; continue; } // the last count wins, as in head and tail
    }
    if (name === SED_COMMAND && has(SED_QUIET_FLAGS, a)) { quietSed = true; continue; }
    if (name === SED_COMMAND && has(SED_SCRIPT_FLAGS, a)) { script = args[k + 1]; k++; continue; }
    if (a.startsWith(OPT) && a !== OPT) continue;
    files.push(a);
  }
  if (name === SED_COMMAND) {
    if (!quietSed) return null;
    if (script === undefined) script = files.shift();
    const kind = script === undefined ? null : sedScript(script);
    if (kind === null) return null;
    bounded = kind === "range";
  }
  if (name === JQ_COMMAND) {
    if (files.shift() !== JQ_WHITELIST.identity) return null;
  }
  return files.length === 1 && files[0] !== OPT ? { file: files[0], bounded } : null;
}
