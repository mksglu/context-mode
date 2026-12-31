// impl/04 §2 (A9-A11, A20), impl/00 §5.2, ADR-0008 (one OUTPUT_CAP), DECISIONS-r3 Q8 (timeout,
// exit class), DEVIATIONS D-M2-2 (journal facts), D-M2-6 (no cut without index), D-M2-T10-1..6.
// ctx_execute: run code in the project dir through the one spawn path (runProcess) and return only
// what it prints. Output that does not fit OUTPUT_CAP is indexed in full and reduced by whole-chunk
// selection; nothing is cut and no byte is lost.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, parse, resolve } from "node:path";
import { z } from "zod/v4";
import {
  BACKGROUND_HOLD_NOTE, BACKGROUND_REPLY_PREFIX, CANCELLED_LINE, COLLECT_MAX_BYTES, EXEC_LANGUAGES, EXEC_PREVIEW_BYTES, EXEC_TIMEOUT_MAX_MS, EXEC_TIMEOUT_MS, OUTPUT_CAP, SHELL_FAMILY, SOURCE_LABEL_MAX_CHARS,
} from "../contracts/constants.ts";
import { CtxError, formatError } from "../contracts/errors.ts";
import type { ExecuteInput, JournalFacts, ToolContext, ToolReply } from "../contracts/types.ts";
import { moreLine, selectChunks } from "../index/select.ts";
import { canonicalKey } from "../journal/append.ts";
import { allowedRootOf, rootsOf } from "../project/contain.ts";
import { capBytes } from "../sandbox/cap.ts";
import { buildChildEnv } from "../sandbox/env.ts";
import { rewriteWindowsBuildTools } from "../sandbox/win-build.ts";
import { findRuntime, noRuntimeError } from "../sandbox/runtimes.ts";
import { runProcess, type RunResult } from "../sandbox/spawn.ts";
import { nodeLaunch } from "../sandbox/host-node.ts";
import { closeDb, openDb } from "../store/db.ts";
import { shortStderr, stderrLine, stderrNotStored, withStderr } from "../index/stderr.ts";
import { indexText } from "../index/text.ts";
import { sourceHandle } from "../store/fts.ts";
import { unknownField } from "./search.ts";
import { checkCall } from "./user-rules.ts";

export type { ExecuteInput } from "../contracts/types.ts";

const TOOL = "ctx_execute";

// §2.1. .strict(): an unknown field is a ZodError, mapped to UNKNOWN_FIELD in step 1.
export const ctxExecuteSchema = z.object({
  language: z.enum(EXEC_LANGUAGES).or(z.string()),
  code: z.string().min(1),
  file: z.string().optional(),
  intent: z.string().optional(),
  timeoutMs: z.number().int().positive().max(EXEC_TIMEOUT_MAX_MS).optional(), // #1669: EXEC_TIMEOUT_MS is the default only
  background: z.boolean().optional(),
  summary: z.boolean().optional(),
}, { error: unknownField }).strict(); // 00 §5.2 step 1: the SDK validates first, so the text lives on the schema

// Interpreter and OS facts (not tunables). A9: runtimes that take code with `-c`; all others get a file.
// D-M2-T10-7: ".js", not ".mjs": Node's syntax detection runs both require() and import code.
const SCRIPT_EXT: Readonly<Record<string, string>> = Object.freeze({
  javascript: ".js", typescript: ".ts", python: ".py", powershell: ".ps1",
});
const SCRIPT_NAME = "code";
const TMP_PREFIX = "ctx-exec-";
// TECH-SPEC GP4: PowerShell scripts carry a UTF-8 BOM plus a console-encoding prelude (D-M2-T10-3).
const PS_BOM = "﻿";
const PS_PRELUDE = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8";
const PS_ARGS: readonly string[] = Object.freeze(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"]);
// GP4/deleted-cwd-no-ansi (#1286): plain output even when the parent sets FORCE_COLOR (D-M2-T10-4).
const PLAIN_OUTPUT_ENV: Readonly<Record<string, string>> = Object.freeze({ NO_COLOR: "1", FORCE_COLOR: "0" });
// Q8 (v1 grep rule): a shell exit 1 with empty stderr is "no match", not an error (D-M2-T10-1).
const SOFT_EXIT = 1;

// Step 9 (D-M2-T10-2): the background launcher runs through runProcess like any other call. "start"
// starts itself again detached in "run" mode, prints that pid and exits; "run" leads the new process
// group, runs the code, then removes the temp dir. The pid names the whole background tree.
// #1612 D-1612-BG-TIMEOUT-1: <ms> after the dir is the caller's own timeoutMs ("0": none given). At that bound "run" removes
// the dir and ends the tree: SIGKILL to the group it leads (POSIX), taskkill /T on the child (Windows). With no timeoutMs
// the tree runs until it ends (a dev server). Its output goes nowhere: a job whose output matters is awaited with a larger timeoutMs (#1669).
export const LAUNCHER = [
  'const { spawn, spawnSync } = require("node:child_process");',
  'const { rmSync } = require("node:fs");',
  "const [mode, dir, ms, ...argv] = process.argv.slice(1);",
  'if (mode === "start") {',
  '  const b = spawn(process.execPath, [...process.execArgv.filter((a) => a !== "--"), "--", "run", dir, ms, ...argv], { detached: true, stdio: "ignore", windowsHide: true });',
  "  b.unref();",
  "  process.stdout.write(String(b.pid));",
  "} else {",
  '  const done = () => { if (dir !== "") rmSync(dir, { recursive: true, force: true }); };',
  '  const c = spawn(argv[0], argv.slice(1), { stdio: "ignore", windowsHide: true });',
  '  const stop = () => { done(); if (process.platform === "win32") spawnSync("taskkill", ["/T", "/F", "/PID", String(c.pid)], { windowsHide: true }); else process.kill(-process.pid, "SIGKILL"); };',
  '  const t = Number(ms) > 0 ? setTimeout(stop, Number(ms)) : undefined;',
  '  const end = () => { clearTimeout(t); done(); };',
  '  c.on("close", end);',
  '  c.on("error", end);',
  "}",
].join("\n");

function fail(text: string, journal?: JournalFacts): ToolReply {
  return journal === undefined ? { text, isError: true, sandboxBytes: 0 } : { text, isError: true, sandboxBytes: 0, journal };
}

// Step 1: one line from the first zod issue.
function schemaLine(issue: z.core.$ZodIssue): string {
  if (issue.code === "unrecognized_keys") return new CtxError("UNKNOWN_FIELD", { f: issue.keys[0] }).toLine();
  return issue.message;
}

// Step 3 (D-M2-T10-5): `resolve` has already removed every "..", and a component that does not exist
// cannot be a symlink, so the nearest existing ancestor decides containment. A file that does not exist
// yet inside the project still runs (GP4/deleted-cwd-no-ansi); the code sees CTX_FILE and decides.
// D-1398-HOST-ROOTS-1: a folder the host granted this call counts as inside.
function fileError(given: string, abs: string, roots: readonly string[], hostRoots: readonly string[] | undefined): ToolReply | null {
  let dir = abs;
  while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir);
  if (allowedRootOf(roots, hostRoots, dir) !== undefined) return null;
  const root = roots[0];
  return { ...fail(new CtxError("OUTSIDE_ROOT", { p: given, root }).toLine()), outsideRoot: true };
}

function takesDashC(language: string, runtime: string): boolean {
  if (language === "shell") return true;
  if (SCRIPT_EXT[language] !== undefined) return false;
  return SHELL_FAMILY.includes(parse(runtime).name);
}

// Step 5 for runtimes that read a file.
function scriptArgv(language: string, runtime: string, file: string): string[] {
  return language === "powershell" ? [runtime, ...PS_ARGS, file] : [runtime, file];
}

function scriptText(language: string, code: string): string {
  return language === "powershell" ? PS_BOM + PS_PRELUDE + "\n" + code : code;
}

function summaryLine(exitCode: number, fullBytes: number): string {
  return "exit " + exitCode + " · " + fullBytes + " B";
}

function echoBlock(language: string, code: string): string {
  return "```" + language + "\n" + code + "\n```";
}

// Step 15: "ctx_execute:" + the code's first line, at most SOURCE_LABEL_MAX_CHARS code points.
function sourceLabel(code: string): string {
  const nl = code.indexOf("\n");
  const first = nl < 0 ? code : code.slice(0, nl);
  return Array.from(TOOL + ":" + first).slice(0, SOURCE_LABEL_MAX_CHARS).join("");
}

// Same text as select.ts moreLine; reserved in the budget so the reply always ends with it (D-M2-6).
function moreReserve(intent: string, label: string): number {
  return Buffer.byteLength(moreLine(intent, label), "utf8");
}

function spawnFailed(argv0: string, cwd: string): string {
  return new CtxError("SPAWN_FAILED", { detail: argv0 + " gave no exit code in " + cwd }).toLine();
}

// D-1650-STDERR-OK-1: a store that cannot open or write never turns a command that succeeded into an error.
async function storedStderr(ctx: ToolContext, label: string, stderr: Buffer): Promise<string> {
  try {
    const db = await openDb(ctx.project, { inCall: true });
    try {
      return stderrLine(db, ctx.project, ctx.sessionId, label, stderr, (id) => 'ctx_search({queries:[""], source:' + JSON.stringify(sourceHandle(id)) + "})");
    } finally {
      closeDb(db);
    }
  } catch (err) {
    return stderrNotStored(stderr, err);
  }
}

// Steps 12-17.
async function finish(input: ExecuteInput, ctx: ToolContext, r: RunResult, exitCode: number, journal: JournalFacts): Promise<ToolReply> {
  const isError = exitCode !== 0 && !(input.language === "shell" && exitCode === SOFT_EXIT && r.stderr.length === 0);
  const combined = r.stdout.toString("utf8") + (exitCode !== 0 ? r.stderr.toString("utf8") : "") + (r.held === true ? "\n" + BACKGROUND_HOLD_NOTE + "\n" : "");
  const fullBytes = Buffer.byteLength(combined, "utf8");
  const sandboxBytes = fullBytes + (exitCode === 0 ? r.stderr.length : 0);
  const head = summaryLine(exitCode, fullBytes);
  const intent = input.intent ?? "";
  // Step 14: the whole reply, summary and echo included, fits; nothing to index (D-M2-T10-6).
  // D-EXEC-BARE-1: exit 0 and the whole output in the reply, no echo: the head line says nothing the
  // reply does not already hold, so the reply is the output. Empty output keeps the head.
  const bare = exitCode === 0 && input.summary !== true && combined !== "";
  // #1650 D-1650-STDERR-OK-1: stderr at exit 0 ends the reply: its text when short, else its size and the call that reads it.
  const label = sourceLabel(input.code);
  let err = exitCode === 0 ? shortStderr(r.stderr) : "";
  if (err === null) {
    err = await storedStderr(ctx, label, r.stderr);
  }
  const errBytes = err === "" ? 0 : Buffer.byteLength(err, "utf8") + 1;
  const direct = (bare ? "" : head + "\n") + (input.summary === true ? echoBlock(input.language, input.code) + "\n" : "") + combined;
  const fits = Buffer.byteLength(head + "\n" + (input.summary === true ? echoBlock(input.language, input.code) + "\n" : "") + combined, "utf8") + errBytes <= OUTPUT_CAP;
  if (intent === "" && fits) {
    return { text: withStderr(direct, err), isError, sandboxBytes, journal };
  }
  // Steps 15-17: index the full output, then select whole chunks within what is left of the cap.
  // D-EXEC-PREVIEW-1: output that does not fit OUTPUT_CAP gets a preview of EXEC_PREVIEW_BYTES; a small
  // output with an intent keeps the whole OUTPUT_CAP budget.
  const budget = (fits ? OUTPUT_CAP : EXEC_PREVIEW_BYTES) - Buffer.byteLength(head, "utf8") - 2 - moreReserve(intent, label) - errBytes;
  const db = await openDb(ctx.project, { inCall: true }); // D-1457-INPROC-DEFER-4
  let picked: { text: string; more: string | null };
  try {
    const { sourceId } = indexText(db, ctx.project, ctx.sessionId, label, combined, "text");
    // D-1575-INTENT-ANY-1 (#1575): an intent that no chunk holds whole ranks by any of its words, and its best match comes
    // back whole: a full chunk (MAX_CHUNK_BYTES) is larger than what the preview leaves after the head and `more:` lines.
    picked = selectChunks(db, sourceId, intent, budget, intent === "" ? {} : { anyWord: true, topBudget: fits ? budget : EXEC_PREVIEW_BYTES });
  } finally {
    closeDb(db);
  }
  const text = head + "\n" + picked.text + (picked.more === null ? "" : "\n" + picked.more);
  return { text: capBytes(withStderr(text, err), OUTPUT_CAP).text, isError, sandboxBytes, journal };
}

async function handler(raw: ExecuteInput, ctx: ToolContext): Promise<ToolReply> {
  // Step 1.
  const parsed = ctxExecuteSchema.safeParse(raw);
  if (!parsed.success) return fail(schemaLine(parsed.error.issues[0]));
  const input: ExecuteInput = parsed.data;
  // D-SEC-TOOL-RULES-1 (M1, S0, M3): the user's deny and ask rules, as the hook applies them; the file by every name it has.
  const refused = checkCall(TOOL, input as unknown as Record<string, unknown>, ctx);
  if (refused !== null) return refused;
  // Steps 2-3.
  const cwd = ctx.project.worktree;
  const extra: Record<string, string> = { ...PLAIN_OUTPUT_ENV };
  if (input.file !== undefined) {
    const abs = resolve(cwd, input.file);
    const bad = fileError(input.file, abs, rootsOf(ctx.project), ctx.hostRoots);
    if (bad !== null) return bad;
    extra.CTX_FILE = abs;
  }
  // Step 4. D-1373-STAT-1: a lookup failure is a named error line, never the generic internal error.
  let runtime: string | null;
  try {
    runtime = findRuntime(input.language);
  } catch {
    runtime = null;
  }
  if (runtime === null) return fail(noRuntimeError(input.language).toLine());
  // Steps 6-7.
  const env = buildChildEnv(process.env, extra);
  const timeoutMs = input.timeoutMs ?? EXEC_TIMEOUT_MS;
  const journal: JournalFacts = { kind: "cmd", key: canonicalKey(TOOL, input.code), path: input.file ?? null, exit_code: null };
  let tmpDir: string | null = null;
  let handedOff = false;
  try {
    // Step 5: argv only, never a parent shell; temp files live outside the project and are removed.
    let argv: string[];
    if (takesDashC(input.language, runtime)) {
      argv = [runtime, "-c", input.language === "shell" ? rewriteWindowsBuildTools(input.code, process.platform) : input.code];
    } else {
      tmpDir = mkdtempSync(join(tmpdir(), TMP_PREFIX));
      const file = join(tmpDir, SCRIPT_NAME + (SCRIPT_EXT[input.language] ?? ""));
      writeFileSync(file, scriptText(input.language, input.code), "utf8");
      argv = scriptArgv(input.language, runtime, file);
    }
    // Step 9.
    if (input.background === true) {
      const node = nodeLaunch(env); // D-R44-OC-HOSTNODE-1: a Bun host's execPath is the host binary
      const bound = String(input.timeoutMs ?? 0); // D-1612-BG-TIMEOUT-1: only the caller's own timeoutMs bounds the tree
      const r = await runProcess([node.file, "-e", LAUNCHER, "--", "start", tmpDir ?? "", bound, ...argv], { cwd, env: node.env, signal: ctx.signal, timeoutMs });
      const pid = r.stdout.toString("utf8");
      if (r.exitCode !== 0 || pid === "" || !Number.isSafeInteger(Number(pid))) return fail(spawnFailed(argv[0], cwd), journal);
      handedOff = true;
      return { text: BACKGROUND_REPLY_PREFIX + pid, isError: false, sandboxBytes: 0, journal };
    }
    // Steps 8, 10, 11.
    const r = await runProcess(argv, { cwd, env, signal: ctx.signal, timeoutMs });
    if (r.killed === "timeout") return fail(new CtxError("TIMEOUT", { ms: timeoutMs }).toLine(), journal);
    if (r.killed === "cancel") return fail(CANCELLED_LINE, journal);
    if (r.killed === "output") return fail(formatError("OUTPUT_TOO_LARGE", { bytes: COLLECT_MAX_BYTES }), journal); // #1611
    // D-M2-T10-4: no exit code = the process did not start (deleted cwd, runtime gone) or died by an
    // outside signal. One line, no fallback directory.
    if (r.exitSignal !== undefined) return fail(formatError("KILLED_BY_SIGNAL", { sig: r.exitSignal }), journal); // #1605
    if (r.exitCode === null) return fail(spawnFailed(argv[0], cwd), journal);
    return await finish(input, ctx, r, r.exitCode, { ...journal, exit_code: r.exitCode });
  } catch (err) {
    // Step 18: one line, never a stack.
    if (err instanceof CtxError) return fail(err.toLine(), journal);
    if (err instanceof Error && typeof (err as NodeJS.ErrnoException).code === "string") {
      return fail(new CtxError("SPAWN_FAILED", { detail: err.message }).toLine(), journal);
    }
    throw err;
  } finally {
    if (tmpDir !== null && !handedOff) rmSync(tmpDir, { recursive: true, force: true });
  }
}

export const ctxExecute = {
  name: TOOL,
  schema: ctxExecuteSchema,
  readOnly: false,
  alwaysLoad: true,
  handler,
} as const;
