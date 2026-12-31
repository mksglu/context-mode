// src/core/tools/run-wrapper.ts — ADR-0016 case B wrapper body, bundled as run.mjs and search.mjs
// (impl/04 §4; DEVIATIONS D-M2-4, D-M3-X1-1..6).
//
// The hook denies a subagent's large shell command and names `node <bundle>/run.mjs <b64 cmd> <b64 deny JSON>
// [<b64 description>]`. run.mjs re-checks the user's own deny rules, runs the command like ctx_execute
// (shell), indexes the full output, prints only the chunks that match the description, and exits with
// the command's own exit code. search.mjs reads more of an indexed output by source id.
import { randomUUID } from "node:crypto";
import { constants as osConstants } from "node:os";
import { dirname, join } from "node:path";
import { getAdapter } from "../../adapters/table.ts";
import {
  COLLECT_MAX_BYTES,
  EXEC_TIMEOUT_MS,
  OUTPUT_CAP,
  PARSE_ERROR_DENY_LINE,
  prefixToolNames,
  PLAIN_OUTPUT_ENV,
  POLICY_UNREADABLE_LINE,
  RUN_FAIL_EXIT,
  RUN_LABEL_PREFIX,
  RUN_MORE_PREFIX,
  RUN_SESSION_PREFIX,
  RUN_TIMEOUT_EXIT,
  RUN_USAGE_LINE,
  RUN_WRAPPER_AGENT,
  SEARCH_TWIN_CALL,
  SEARCH_USAGE_LINE,
  SEARCH_WRAPPER_FILE,
  shellWord,
  SOURCE_LABEL_MAX_CHARS,
  REQUIRE_SECURITY_ENV,
  USER_ASK_REASON_PREFIX, USER_ASK_REFUSED_SUFFIX,
  USER_DENY_REASON_PREFIX,
} from "../contracts/constants.ts";
import { CtxError } from "../contracts/errors.ts";
import type { CanonicalHookEvent, DbHandle, ProjectContext } from "../contracts/types.ts";
import { selectChunks } from "../index/select.ts";
import { isLongLabel, parseSourceHandle, shownLabel, SOURCE_ID_PREFIX, sourceHandle } from "../store/fts.ts";
import { betKeyOfSource, isLostBet, markLostBet } from "../store/lost-bet.ts";
import { pageEnd, pageStart, sourceText } from "../store/ordered-read.ts";
import { decide } from "../policy/decide.ts";
import { readUserRules, ruleDirsOf } from "../policy/user-deny.ts";
import { RUN_GRANT_KEY, takeAskGrant } from "../policy/ask-grant.ts";
import { resolveProject } from "../project/resolve.ts";
import { capBytes } from "../sandbox/cap.ts";
import { buildChildEnv } from "../sandbox/env.ts";
import { findRuntime, noRuntimeError } from "../sandbox/runtimes.ts";
import { runProcess } from "../sandbox/spawn.ts";
import { closeDb, openDb } from "../store/db.ts";
import { shortStderr, stderrLine, withStderr } from "../index/stderr.ts";
import { indexText } from "../index/text.ts";

const SHELL = "shell";
const BASH = "Bash";

/** Write, then exit once stdout and stderr have drained (a piped stdout is async). */
function exit(code: number, out: string, err: string): Promise<never> {
  return new Promise<never>(() => {
    process.stderr.write(err, () => process.stdout.write(out, () => process.exit(code)));
  });
}

function decode(b64: string): string {
  return Buffer.from(b64, "base64").toString("utf8");
}

// §4 step 3: argv[3] is the hook's deny rules snapshot, base64 JSON string[]; anything else is a usage error.
function denyRules(b64: string): string[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(decode(b64));
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || !parsed.every((r) => typeof r === "string")) return null;
  return parsed as string[];
}

// D-M3-X1-1: the user's own rules refuse; a routing deny is why the hook sent the command here.
function userPolicyDeny(reason: string): boolean {
  const prefix = getAdapter(RUN_WRAPPER_AGENT).toolNamePrefix; // D-HL-NAMES-1: decide() names tools as this row does
  return reason.startsWith(USER_DENY_REASON_PREFIX) || reason === prefixToolNames(POLICY_UNREADABLE_LINE, prefix)
    || reason === prefixToolNames(PARSE_ERROR_DENY_LINE, prefix);
}

// §4 step 5, D-M3-X1-3: the project is the wrapper's cwd (the subagent's Bash cwd), one path.
function projectOf(argv: string[], cwd: string): ProjectContext {
  return resolveProject(RUN_WRAPPER_AGENT, { env: { CLAUDE_PROJECT_DIR: cwd }, argv, cwd });
}

// §4 step 7: "run.mjs:" + the command's first line, at most SOURCE_LABEL_MAX_CHARS code points (as execute.ts).
function sourceLabel(command: string): string {
  const nl = command.indexOf("\n");
  const first = nl < 0 ? command : command.slice(0, nl);
  return Array.from(RUN_LABEL_PREFIX + first).slice(0, SOURCE_LABEL_MAX_CHARS).join("");
}

// §4 step 9, ADR-0016 template: more: node '<bundle>/search.mjs' <source-id> '<terms>'.
// D-CC-POINTER-5: POSIX single-quoted words, so the shell runs no $( ), backtick or $VAR in the description.
function moreLine(bundleDir: string, sourceId: number, terms: string): string {
  return RUN_MORE_PREFIX + shellWord(join(bundleDir, SEARCH_WRAPPER_FILE)) + " " + sourceId + " " + shellWord(terms);
}

function bytes(s: string): number {
  return Buffer.byteLength(s, "utf8");
}

// #1613 D-1613-RUN-CANCEL-1: the signals a host or a user sends to cancel the Bash call that runs run.mjs (its timeout, an
// interrupt, a closed terminal). The command runs in its own process group (detached, for the tree kill), so it never gets
// them itself: the first one cancels the run as ctx_execute's cancel does, and a second one exits at once.
const CANCEL_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
const SIGNAL_EXIT_BASE = 128; // the shell's exit code for a command a signal ended

function cancelOnSignal(): { signal: AbortSignal; code: () => number | undefined } {
  const ac = new AbortController();
  let code: number | undefined;
  for (const sig of CANCEL_SIGNALS) {
    process.on(sig, () => {
      if (code !== undefined) process.exit(code);
      code = SIGNAL_EXIT_BASE + osConstants.signals[sig];
      ac.abort();
    });
  }
  return { signal: ac.signal, code: () => code };
}

// D-SEC-SHELL-1 (M5): the ask rule the command matches, as the hook names it, else null. decide() applies ask rules to the
// command a run.mjs call carries, so the command is wrapped the way the hook wrote it.
function askRule(ev: CanonicalHookEvent, row: ReturnType<typeof getAdapter>, project: ProjectContext, ask: string[]): string | null {
  if (ask.length === 0) return null;
  const tool = ev.tool as NonNullable<CanonicalHookEvent["tool"]>;
  const asked = decide({ ...ev, tool: { ...tool, name: "ctx_execute", canonicalName: "ctx_execute", input: { language: SHELL, code: String(tool.input.command) } } }, row, [], project, ask);
  return asked.kind === "ask" && asked.reason.startsWith(USER_ASK_REASON_PREFIX) ? asked.reason : null;
}

/** impl/04 §4: run.mjs. `argv` is process.argv: [node, run.mjs, <b64 cmd>, <b64 deny JSON>, <b64 description>?]. */
export async function runWrapperMain(argv: string[], env: NodeJS.ProcessEnv): Promise<never> {
  // Steps 1-2.
  const cmdArg = argv[2];
  const rulesArg = argv[3];
  if (cmdArg === undefined || cmdArg === "" || rulesArg === undefined) return exit(RUN_FAIL_EXIT, "", RUN_USAGE_LINE + "\n");
  const command = decode(cmdArg);
  const rules = denyRules(rulesArg);
  if (rules === null) return exit(RUN_FAIL_EXIT, "", RUN_USAGE_LINE + "\n");
  const description = argv[4] === undefined ? "" : decode(argv[4]);
  const cancel = cancelOnSignal();
  const cwd = process.cwd();
  const sessionId = RUN_SESSION_PREFIX + randomUUID();
  const row = getAdapter(RUN_WRAPPER_AGENT);
  try {
    const project = projectOf(argv, cwd);
    // Steps 3-4: the full deny pipeline on the decoded command, with the rules the hook read and (D-SEC-SHELL-1, M5) the
    // user's own rules read again here, so a run.mjs call with an empty list on its argv runs no denied command.
    // null without the flag (no present file parses): the argv rules alone, as before; with it, or a bad managed file: refused.
    const own = readUserRules(ruleDirsOf(project), RUN_WRAPPER_AGENT, env);
    if ((own !== null && own.closed === true) || (own === null && env[REQUIRE_SECURITY_ENV] === "1")) {
      return exit(RUN_FAIL_EXIT, "", prefixToolNames(POLICY_UNREADABLE_LINE, row.toolNamePrefix) + "\n");
    }
    const ev: CanonicalHookEvent = {
      event: "PreToolUse",
      agent: RUN_WRAPPER_AGENT,
      sessionId,
      cwd,
      tool: { name: BASH, canonicalName: BASH, input: { command, description } },
    };
    const d = decide(ev, row, own === null ? rules : [...rules, ...own.deny], project);
    if (d.kind === "deny" && userPolicyDeny(d.reason)) return exit(RUN_FAIL_EXIT, "", d.reason + "\n");
    // An ask rule cannot be asked about here: the command runs only when the hook asked about this run.mjs call (a grant by
    // its command, D-SEC-TOOL-RULES-1), else it is refused, its rule named.
    const ask = own === null ? null : askRule(ev, row, project, own.ask);
    if (ask !== null && !takeAskGrant(project.projectDir, RUN_GRANT_KEY + command, BASH)) return exit(RUN_FAIL_EXIT, "", ask + USER_ASK_REFUSED_SUFFIX + "\n");
    // Step 6: as ctx_execute with language "shell" (§2.3 steps 4-8, 10).
    const runtime = findRuntime(SHELL);
    if (runtime === null) throw noRuntimeError(SHELL);
    const r = await runProcess([runtime, "-c", command], {
      cwd,
      env: buildChildEnv(env, { ...PLAIN_OUTPUT_ENV }),
      signal: cancel.signal,
      timeoutMs: EXEC_TIMEOUT_MS,
    });
    // Step 11.
    if (r.killed === "timeout") return exit(RUN_TIMEOUT_EXIT, new CtxError("TIMEOUT", { ms: EXEC_TIMEOUT_MS }).toLine() + "\n", "");
    if (r.killed === "output") return exit(RUN_FAIL_EXIT, new CtxError("OUTPUT_TOO_LARGE", { bytes: COLLECT_MAX_BYTES }).toLine() + "\n", ""); // #1611
    // D-1613-RUN-CANCEL-1: a cancelled run reports the output so far, with the shell's code for the signal.
    const exitCode = r.killed === "cancel" ? cancel.code() ?? null : r.exitCode;
    if (exitCode === null) throw new CtxError("SPAWN_FAILED", { detail: runtime + " gave no exit code in " + cwd });
    const combined = r.stdout.toString("utf8") + (exitCode !== 0 ? r.stderr.toString("utf8") : "");
    const head = "exit " + exitCode + " · " + bytes(combined) + " B";
    // Steps 7-9.
    const db = await openDb(project, { inCall: true }); // D-1457-AFTER-REPLY-1: the index step is the server's, after a reply
    let text: string;
    try {
      const { sourceId } = indexText(db, project, sessionId, sourceLabel(command), combined, "text");
      const dir = dirname(argv[1] ?? "");
      const more = moreLine(dir, sourceId, description);
      // #1650 D-1650-STDERR-OK-1: as in ctx_execute; blank terms read the stored stderr in order.
      const err = (exitCode === 0 ? shortStderr(r.stderr) : "") ??
        stderrLine(db, project, sessionId, sourceLabel(command), r.stderr, (id) => "node " + shellWord(join(dir, SEARCH_WRAPPER_FILE)) + " " + id + " ''");
      const picked = selectChunks(db, sourceId, description, OUTPUT_CAP - bytes(head) - bytes(more) - 2 - (err === "" ? 0 : bytes(err) + 1));
      text = withStderr(head + "\n" + picked.text + (picked.more === null ? "" : "\n" + more), err);
    } finally {
      closeDb(db);
    }
    // Step 10.
    return exit(exitCode, capBytes(text, OUTPUT_CAP).text + "\n", "");
  } catch (err) {
    if (err instanceof CtxError) return exit(RUN_FAIL_EXIT, "", err.toLine() + "\n");
    throw err;
  }
}

/** D-M3-X1-2: search.mjs <source-id> '<terms>' [<project dir>]: the chunks of one indexed output that match the terms.
 * D-CC-POINTER-2 (#1358): the source id is the number or the short handle (s<base36>) a replace names; the
 * optional project dir lets the call work from any cwd. D-1466-TWIN-READ-1 (#1466): blank terms read the output in
 * order, as the ctx_search ordered read does; a fifth word is the byte offset of the page. */
export async function searchWrapperMain(argv: string[], _env: NodeJS.ProcessEnv): Promise<never> {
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
    const db = await openDb(projectOf(argv, projectDir), { inCall: true }); // D-1457-AFTER-REPLY-1
    let text: string;
    try {
      const searchPath = join(dirname(argv[1] ?? ""), SEARCH_WRAPPER_FILE);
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

// D-1466-TWIN-READ-1 (#1466, D-1372-ORDERED-READ-1): one page of the stored output in order: a head line, the bytes, and
// a More: line with the next search.mjs call when bytes are left. The page and its newline fit OUTPUT_CAP.
// D-0027-LOSTBET-1 case a (ADR-0027 FR5): a page that reaches 50% or more of a replaced output marks the bet on its tool
// key lost in the session that made it, as the ctx_search ordered read does. Marked once; a failed mark changes nothing.
function orderedPage(db: DbHandle, id: number, offset: number, moreOf: (end: number) => string): string | null {
  const row = db.raw.prepare("SELECT session_id, label FROM sources WHERE id = ?").get(id) as { session_id: string; label: string } | undefined;
  if (row === undefined) return null;
  const buf = Buffer.from(sourceText(db, id), "utf8");
  const total = buf.length;
  if (total === 0) return null;
  const name = isLongLabel(row.label) ? shownLabel(row.label, id) : JSON.stringify(row.label);
  const start = pageStart(buf, offset);
  if (start >= total) return "No more text past offset " + start + " in source " + name + " (" + total + " B).";
  const headOf = (end: number): string => "Source " + name + " in order, bytes " + start + "-" + end + " of " + total + ":";
  const end = pageEnd(buf, start, OUTPUT_CAP - 1, bytes(headOf(total)), bytes(moreOf(total)));
  const key = end * 2 >= total ? betKeyOfSource(db, row.session_id, row.label, sourceHandle(id)) : null;
  if (key !== null && !isLostBet(db, row.session_id, key)) markLostBet(db, row.session_id, key, "ordered-read", sourceHandle(id));
  return headOf(end) + "\n" + buf.subarray(start, end).toString("utf8") + (end < total ? "\n" + moreOf(end) : "");
}
