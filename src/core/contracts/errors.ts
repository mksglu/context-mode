// impl/01 §4, impl/00 §3.3. Every error is one line: "<cause>. Fix: <action>" (P1, PRD §13).

export type ErrorCode =
  | "NODE_TOO_OLD" | "NO_SQLITE" | "DB_GONE" | "NO_PROJECT" | "UNKNOWN_FIELD"
  | "TIMEOUT" | "OUTPUT_TOO_LARGE" | "NO_RUNTIME" | "FETCH_FAILED" | "SSRF" | "OUTSIDE_ROOT"
  | "INVALID_ARGS" | "ONE_OF_INPUT" | "SPAWN_FAILED" | "KILLED_BY_SIGNAL"
  | "DB_CORRUPT" | "SCHEMA_STALE" | "STORE_MIGRATING" | "NO_GIT_DIR" | "NO_HOME" // store additions, DEVIATIONS D-M1-2
  | "NO_GIT_BASH" | "PLUGIN_ROOT_MISSING" | "BUNDLE_HASH_MISMATCH" | "CONFIG_PARSE_FAILED"; // tools-ops additions, impl/07 A-T2

export const ERROR_TEXT: Readonly<Record<ErrorCode, string>> = Object.freeze({
  NODE_TOO_OLD: "Context Mode needs Node 24.15.0 or newer; you have <v> (<file>). Fix: nvm install 24, or install it from https://nodejs.org; put it first on PATH, then restart the agent.", // #1328 D-NODE-OLD-1, #1530 D-1530-NODE-FILE-1
  NO_SQLITE: "node:sqlite failed to load. Fix: run ctx_doctor.",
  DB_GONE: "context.db is gone and its WAL file is still in place. Fix: run ctx_doctor once; it keeps the WAL file in a dated folder and starts a new index.", // D-ORPHAN-WAL-1
  NO_PROJECT: "Project source <kind> is missing. Fix: run ctx_doctor.",
  UNKNOWN_FIELD: 'Unknown field "<f>". Fix: use "queries".',
  TIMEOUT: "Timed out after <ms> ms. Fix: pass ctx_execute a larger timeoutMs, or background: true if you need no output.", // #1669 D-1669-EXEC-CEILING-1
  OUTPUT_TOO_LARGE: "Output passed <bytes> bytes, more than one call can index; the command was stopped. Fix: write the output to a file and read it in parts.", // #1611 D-1611-COLLECT-BOUND-1
  NO_GIT_BASH: "Git Bash not found. Fix: install Git for Windows.", // D-VT-WINBASH-1
  NO_RUNTIME: "No <lang> runtime on PATH. Fix: install it or pick another language.",
  FETCH_FAILED: "Fetch failed: <code>. Fix: check the URL or proxy.",
  SSRF: "Blocked private address <host>. Fix: use a public URL.",
  OUTSIDE_ROOT: "Path <p> is outside the project and the folders added to this session. Fix: use a path inside <root>, or add its folder to the session (Claude Code /add-dir, Codex --add-dir).", // #1398 D-1398-HOST-ROOTS-1
  INVALID_ARGS: "Invalid argument <field>. Fix: <action>.",
  ONE_OF_INPUT: "Pass exactly one of <names>. Fix: drop the extra field.",
  SPAWN_FAILED: "Failed to start the process: <detail>. Fix: check the command and PATH.",
  KILLED_BY_SIGNAL: "Killed by signal <sig>: the process started and the signal ended it. Fix: check what sent <sig> (the command itself, a memory limit or a timeout tool); the command and PATH are fine.", // #1605 D-1605-BATCH-SIGNAL-1
  DB_CORRUPT: "context.db failed integrity_check. Fix: run ctx_doctor.",
  SCHEMA_STALE: "context.db schema is version <found>, expected <want>. Fix: run ctx_doctor.",
  STORE_MIGRATING: "context.db moves from schema version <found> to <want> after this reply. Fix: call the tool again in a moment.", // #1597 D-1597-REBUILD-DEFER-1
  NO_GIT_DIR: "No git repository at <path>. Fix: run context-mode inside a git repository.",
  NO_HOME: "Env var <name> is not set. Fix: set <name> to your home directory.",
  PLUGIN_ROOT_MISSING: "Plugin root for <agent> not found at <path>. Fix: run ctx_upgrade.", // impl/07 §1 Errors
  BUNDLE_HASH_MISMATCH: "Fetched bundle hash does not match SHA256SUMS. Fix: run ctx_upgrade again.", // impl/07 §6 Errors
  CONFIG_PARSE_FAILED: "<agent> config at <path> did not parse as <format>. Fix: fix the syntax error and re-run ctx_upgrade.", // impl/07 §2 Errors
});

// #1671 D-1671-NEWER-STORE-1: SCHEMA_STALE with found above want is a store a newer context-mode wrote (every harness copy
// shares one store per checkout). The store never downgrades and ctx_doctor D8 only names this copy, so "run ctx_doctor"
// was a dead end there; this line names the update of this copy. Same code, so hook error labels and D5 read as before.
export const SCHEMA_NEWER_TEXT = "context.db schema is version <found>, newer than the <want> this context-mode reads; your data stays as it is. Fix: update this context-mode with its agent's own update command (ctx_doctor D1 names it), then restart the agent.";

function templateOf(code: ErrorCode, vars: Record<string, string | number>): string {
  if (code === "SCHEMA_STALE" && Number(vars.found) > Number(vars.want)) return SCHEMA_NEWER_TEXT;
  return ERROR_TEXT[code];
}

// impl/01 §4.3: one left-to-right scan for <name> tokens, no regex.
export function formatError(code: ErrorCode, vars: Record<string, string | number>): string {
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
      out += template.slice(i); // unterminated "<": literal text to the end (A-C5)
      break;
    }
    if (template[j] === "<") {
      out += "<"; // second "<" before any ">": the first one is literal (A-C5)
      i += 1;
      continue;
    }
    const name = template.slice(i + 1, j);
    const value = vars[name];
    if (value === undefined) throw new Error("formatError: missing var " + name + " for " + code); // A-C3
    out += String(value);
    i = j + 1;
  }
  return out;
}

export class CtxError extends Error {
  readonly code: ErrorCode;
  readonly vars: Record<string, string | number>;
  constructor(code: ErrorCode, vars?: Record<string, string | number>) {
    super(formatError(code, vars ?? {}));
    this.code = code;
    this.vars = vars ?? {};
  }
  toLine(): string {
    return this.message;
  }
}
