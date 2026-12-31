// src/core/tools/doctor.ts — ctx_doctor thin handler (impl/07 §5, ADR-0010, impl/11 §1).
// Runs D1-D11 in DOCTOR_CHECK_ORDER through the ops/doctor-* row builders, heals context.db when D8's
// integrity_check failed (the one write, ops/db-heal.ts), renders buildReport. Never isError: a broken
// check is a row, not a tool error. DEVIATIONS D-M5-arch-3/4/5, D-M5-U1-6, D-M5-D6-1..3.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod/v4";
import { getAdapter } from "../../adapters/table.ts";
import {
  D5_LAST_HOOK_ERROR, D5_PAST_HOOK_ERROR, DOCTOR_CHECK_ORDER, DOCTOR_DOCS_LABEL, DOCTOR_DOCS_LINK, DOCTOR_LABEL, OWNER_PID_EXT, OWNERS_DIR_NAME,
  NATIVE_INSTALL, OMP_LIST_COMMAND, PI_LIST_COMMAND, PROJECTS_DIR_NAME, REPORT_ENV_ENUMS, BUNDLE_SHA, DOCTOR_GIT_TIMEOUT_MS, REPORT_CAP, REPORT_SOURCE_LABEL,
} from "../contracts/constants.ts";
import { CtxError } from "../contracts/errors.ts";
import type {
  AdapterRow, CtxDoctorInput, DbHandle, DoctorCheckId, DoctorRow, ProjectContext, ToolContext, ToolReply,
} from "../contracts/types.ts";
import { ownBundleDir } from "../ops/bundle-dir.ts";
import { checkDoubleFire, checkHostConfig, checkV1Leftovers, ompInfoLines, replaceTriggerInfoLines } from "../ops/doctor-config.ts";
import { checkDb, checkIndex } from "../ops/doctor-db.ts";
import type { DbCheck } from "../ops/doctor-db.ts";
import { bundleVersion, npmRegistryUrl, checkMcp, checkMode, checkNode, checkProject, checkRuntimes, checkShell, checkVersion, needsProjectRow, noProjectRow, projectOrMissing } from "../ops/doctor-env.ts";
import { checkHookRoundTrip } from "../ops/doctor-hook.ts";
import { lastHookError } from "../hooks/fallback.ts";
import { healD8, healOrphan } from "../ops/db-heal.ts";
import { forgetIntegrity } from "../ops/integrity.ts";
import { buildReport, buildReportHead } from "../ops/report.ts";
import { unsupportedHostOf } from "../ops/unsupported-host.ts";
import type { UnsupportedHost } from "../contracts/constants.ts";
import type { AgentId } from "../contracts/agents.ts";
import { UNSUPPORTED_HOST_LINE } from "../ops/unsupported-host.ts";
import { environmentLine, runtimeInfo, writeIssueReport } from "../ops/doctor-issue.ts";
import { claudeDirOf, hostUpdateCommand, codexDirOf, codexRunDirOf, homeDirOf, copilotDirOf, geminiDirOf, kiroDirOf, opencodeCacheDirOf, opencodeDirOf, piAgentDirOf, requireHomeDir, resolveConfigDir } from "../project/config-dir.ts";
import { indexText } from "../index/text.ts";
import { buildChildEnv } from "../sandbox/env.ts";
import { ruleDirsOf, skippedRuleFiles } from "../policy/user-deny.ts";
import { closeDb, openDb } from "../store/db.ts";

export type { CtxDoctorInput } from "../contracts/types.ts";

/** Process facts the checks read; the handler builds them from the live process (D-M5-D6-1). */
export interface DoctorHost {
  env: NodeJS.ProcessEnv;      // live env: HOME for host configs and ~/.context-mode, PATH for git and node
  bundleDir: string;           // directory of the running server bundle; hook.mjs and fixtures/ sit here
  piCwd: string | undefined;   // Pi's ctx.cwd captured at plugin load; undefined for every other agent
}

// impl/07 §5: no input fields; any key is rejected by the server before the handler runs.
export const ctxDoctorSchema = z.object({}).strict();

function lineOf(err: unknown): string {
  if (err instanceof CtxError) return err.toLine();
  return err instanceof Error ? err.message : String(err);
}

// ADR-0010 "doctor always answers": a check that throws is reported as UNKNOWN with its cause (D-M5-D6-2).
async function guard(id: DoctorCheckId, run: () => DoctorRow | Promise<DoctorRow>): Promise<DoctorRow> {
  try {
    return await run();
  } catch (err) {
    return { id, label: DOCTOR_LABEL[id], status: "UNKNOWN", detail: lineOf(err) };
  }
}

// D5 Codex trust sub-case reads the journal; doctor never creates context.db, so no file means no handle.
async function codexDb(project: ProjectContext, adapter: AdapterRow): Promise<DbHandle | null> {
  if (adapter.id !== "codex" || !existsSync(project.dbPath)) return null;
  try {
    return await openDb(project, { readOnly: true });
  } catch {
    return null; // a stale or corrupt DB is D8's row; D5 then sees no journal
  }
}

/** D-1340-AGY-D1-1: the D1 update hint. On a host we do not support, the supported agent's own update command would be false advice (#1340), so D1 shows the unsupported-host line instead. */
export function d1UpdateCommand(agent: AgentId, env: NodeJS.ProcessEnv, other: UnsupportedHost | undefined, hostMajor?: number, bundleDir?: string): string {
  return other === undefined ? hostUpdateCommand(agent, env, process.platform, hostMajor, bundleDir) : UNSUPPORTED_HOST_LINE(other.name);
}

function unsupportedRow(id: "D3" | "D5", h: UnsupportedHost): DoctorRow {
  return { id, label: DOCTOR_LABEL[id], status: "WARN", detail: UNSUPPORTED_HOST_LINE(h.name) }; // no fix command: setup never writes config for it
}

async function hookRow(ctx: ToolContext, project: ProjectContext, adapter: AdapterRow, host: DoctorHost): Promise<DoctorRow> {
  const db = await codexDb(project, adapter);
  const runStart = Date.now();
  try {
    const row = await checkHookRoundTrip({
      worktree: project.worktree,
      agent: adapter.id,
      bundleDir: host.bundleDir,
      env: buildChildEnv(host.env),
      signal: ctx.signal,
      codexConfigDir: codexDirOf(host.env, requireHomeDir(host.env)), // = codexRunDirOf: runDoctorChecks sets CODEX_HOME for codex (D-CODEX-HOME-RUN-1)
      db,
    });
    // D-HNE-GUARD-1: the hook never errors, it logs; D5 names the last logged failure so the user sees it.
    const last = lastHookError(host.env);
    if (last === null) return row;
    // D-D5-PAST-1: only an error logged since this run began is current; an older line is labelled past (the log stays whole).
    const text = Date.parse(last.ts) >= runStart ? D5_LAST_HOOK_ERROR : D5_PAST_HOOK_ERROR;
    return { ...row, detail: row.detail + text(last.ts, last.stage, last.label) };
  } finally {
    if (db !== null) closeDb(db);
  }
}

// D-M5-D5-1 needs this server's id: the owner file whose PID is this process (impl/02 §7). None -> "".
function ownServerId(configDir: string, projectKey: string): string {
  const dir = join(configDir, PROJECTS_DIR_NAME, projectKey, OWNERS_DIR_NAME);
  if (!existsSync(dir)) return "";
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(OWNER_PID_EXT)) continue;
    if (readFileSync(join(dir, name), "utf8").trim() === String(process.pid)) return basename(name, OWNER_PID_EXT);
  }
  return "";
}

/** impl/07 §5: D1-D10 one at a time in DOCTOR_CHECK_ORDER, then step 7 (D8 heal) after every row is built. */
export async function runDoctorChecks(ctx: ToolContext, adapter: AdapterRow, host0: DoctorHost): Promise<DoctorRow[]> {
  // D-CODEX-HOME-RUN-1: a Codex session may start the server with HOME and CODEX_HOME unset; D3, D4, D5 and every codex
  // app-server call then read the Codex home the running plugin sits in, so CODEX_HOME names it from here on.
  const host = adapter.id === "codex" ? { ...host0, env: { ...host0.env, CODEX_HOME: codexRunDirOf(host0.env, homeDirOf(host0.env) ?? "", host0.bundleDir) } } : host0;
  const env = host.env;
  // D-1410-DOCTOR-NO-PROJECT-1 (ADR-0014 §1): an unresolved project is the D7 FAIL row; project-scoped rows wait for it.
  const p = projectOrMissing(ctx);
  if ("missing" in p) return noProjectRows(ctx, adapter, host, p.missing);
  const project = p.project;
  const other = adapter.installMode === "in-process" ? undefined : unsupportedHostOf({ clientName: ctx.clientInfo?.name, bundleDir: host.bundleDir, worktree: spawnDirOf(ctx), env }); // D-UNSUPPORTED-HOSTS-1: the host is known and not supported; Pi and OpenCode run in process, so a terminal env var (CURSOR_TRACE_ID) never names another host
  let integrityFailed = false;
  let orphan: DbCheck["orphan"] = [];
  const checks: Record<DoctorCheckId, () => DoctorRow | Promise<DoctorRow>> = {
    D1: () => checkVersion({ bundleSha: BUNDLE_SHA, version: bundleVersion(host.bundleDir), ...d1Registry(env), timeoutMs: DOCTOR_GIT_TIMEOUT_MS, env: buildChildEnv(env), cwd: project.worktree, signal: ctx.signal, updateCommand: d1UpdateCommand(adapter.id, env, other, ctx.hostMajor, host.bundleDir) }),
    D2: () => checkNode({ nodeVersion: process.version, bunVersion: process.versions.bun, pathNode: { cwd: process.cwd(), env: buildChildEnv(env), signal: ctx.signal, timeoutMs: DOCTOR_GIT_TIMEOUT_MS } }),
    D3: () => other !== undefined ? unsupportedRow("D3", other) : checkHostConfig(adapter, env, project.worktree), // D-UNSUPPORTED-HOSTS-1
    D4: () => checkV1Leftovers(adapter.id, requireHomeDir(env), { project: project.worktree, piAgentDir: piAgentDirOf(env, requireHomeDir(env)), claudeDir: claudeDirOf(env, requireHomeDir(env)), codexDir: codexDirOf(env, requireHomeDir(env)), geminiDir: geminiDirOf(env, requireHomeDir(env)), copilotDir: copilotDirOf(env, requireHomeDir(env)), kiroDir: kiroDirOf(env, requireHomeDir(env)), opencodeDir: opencodeDirOf(env, requireHomeDir(env)), opencodeCacheDir: opencodeCacheDirOf(env, requireHomeDir(env)) }),
    D5: () => other !== undefined ? unsupportedRow("D5", other) : hookRow(ctx, project, adapter, host),
    D5b: () => checkDoubleFire(adapter.id, project.worktree, host),
    D6: () => checkMcp(ctx, adapter),
    D7: () => checkProject({ project, adapter, piCwd: host.piCwd }),
    D8: async () => {
      const r = await checkDb(project, { bundleDir: host.bundleDir, version: bundleVersion(host.bundleDir), sha: BUNDLE_SHA }, { env: buildChildEnv(env), signal: ctx.signal }); // D-1425-D8-NEWER-1, D-1672-INTEGRITY-CHILD-1
      integrityFailed = r.integrityFailed;
      orphan = r.orphan;
      return r.row;
    },
    D9: () => checkIndex(project),
    D10: () => checkMode(adapter, ctx.hostPermission, skippedRuleFiles(ruleDirsOf(project), adapter.id, env)), // D-1331-OC-PERM-1, D-1470-SETTINGS-SKIP-1
    D11: () => checkRuntimes(env, checkShell(env)),
  };
  const rows: DoctorRow[] = [];
  for (const id of DOCTOR_CHECK_ORDER) rows.push(await guard(id, checks[id]));
  const at = DOCTOR_CHECK_ORDER.indexOf("D8");
  // D-ORPHAN-WAL-1: a missing context.db with its WAL left: move the WAL files aside, start a new index.
  if (orphan.length > 0) {
    const files = orphan;
    rows[at] = await guard("D8", () => healOrphan(project, files, rows[at] as DoctorRow));
    return rows;
  }
  if (!integrityFailed) return rows;
  // Step 7: the sole write. healD8 returns the updated D8 row (PASS lossless, or FAIL recreate).
  forgetIntegrity(project.dbPath); // the heal changes the store (D-1672-INTEGRITY-CHILD-1)
  rows[at] = await guard("D8", () => {
    const configDir = resolveConfigDir(env);
    return healD8({ project, configDir, serverId: ownServerId(configDir, project.projectKey), row: rows[at] as DoctorRow });
  });
  return rows;
}

/** #1556 D-1556-SPAWN-DIR-1: the dir that names the host: the project, or the spawn cwd when no project resolved. */
/** #1645 D-1645-NPM-REGISTRY-1: D1 reads the dist-tags of the registry npm installs from (env, user and global npmrc). */
function d1Registry(env: NodeJS.ProcessEnv): { registryUrl: string; registryHost?: string } {
  const r = npmRegistryUrl(env, homeDirOf(env) ?? "");
  return r.host === undefined ? { registryUrl: r.url } : { registryUrl: r.url, registryHost: r.host };
}

function spawnDirOf(ctx: ToolContext): string {
  const p = projectOrMissing(ctx);
  return "project" in p ? p.project.worktree : process.cwd();
}

/** D-1410-DOCTOR-NO-PROJECT-1: the rows when the project did not resolve. Host-wide checks run as usual (D1 git runs in
 *  the spawn cwd, D4 scans home only); D7 FAILs with the missing source; D3, D5, D5b, D8, D9 wait for the project. */
async function noProjectRows(ctx: ToolContext, adapter: AdapterRow, host: DoctorHost, missing: string): Promise<DoctorRow[]> {
  const env = host.env;
  const other = adapter.installMode === "in-process" ? undefined : unsupportedHostOf({ clientName: ctx.clientInfo?.name, bundleDir: host.bundleDir, worktree: spawnDirOf(ctx), env });
  const wait = (id: DoctorCheckId) => () => needsProjectRow(id);
  const checks: Record<DoctorCheckId, () => DoctorRow | Promise<DoctorRow>> = {
    D1: () => checkVersion({ bundleSha: BUNDLE_SHA, version: bundleVersion(host.bundleDir), ...d1Registry(env), timeoutMs: DOCTOR_GIT_TIMEOUT_MS, env: buildChildEnv(env), cwd: process.cwd(), signal: ctx.signal, updateCommand: d1UpdateCommand(adapter.id, env, other, ctx.hostMajor, host.bundleDir) }),
    D2: () => checkNode({ nodeVersion: process.version, bunVersion: process.versions.bun, pathNode: { cwd: process.cwd(), env: buildChildEnv(env), signal: ctx.signal, timeoutMs: DOCTOR_GIT_TIMEOUT_MS } }),
    D3: other !== undefined ? () => unsupportedRow("D3", other) : wait("D3"),
    D4: () => checkV1Leftovers(adapter.id, requireHomeDir(env), { piAgentDir: piAgentDirOf(env, requireHomeDir(env)), claudeDir: claudeDirOf(env, requireHomeDir(env)), codexDir: codexDirOf(env, requireHomeDir(env)), geminiDir: geminiDirOf(env, requireHomeDir(env)), copilotDir: copilotDirOf(env, requireHomeDir(env)), kiroDir: kiroDirOf(env, requireHomeDir(env)), opencodeDir: opencodeDirOf(env, requireHomeDir(env)), opencodeCacheDir: opencodeCacheDirOf(env, requireHomeDir(env)) }),
    D5: other !== undefined ? () => unsupportedRow("D5", other) : wait("D5"),
    D5b: wait("D5b"),
    D6: () => checkMcp(ctx, adapter),
    D7: () => noProjectRow(missing),
    D8: wait("D8"),
    D9: wait("D9"),
    D10: () => checkMode(adapter, ctx.hostPermission),
    D11: () => checkRuntimes(env, checkShell(env)),
  };
  const rows: DoctorRow[] = [];
  for (const id of DOCTOR_CHECK_ORDER) rows.push(await guard(id, checks[id]));
  return rows;
}

// D-M5-D6-3: only env keys with a closed enum (REPORT_ENV_ENUMS) reach the report; others carry no fact.
function reportEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of Object.keys(REPORT_ENV_ENUMS)) {
    const value = env[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}

/**
 * D-DOCTOR-ISSUE-1: the reply. Line 1 is the environment line, then the table; when a row FAILs, the full issue
 * report goes to ~/.context-mode/reports/ and three lines under the table name it, the gh command and the form URL.
 */
export async function doctorReply(ctx: ToolContext, host: DoctorHost): Promise<ToolReply> {
  const adapter = getAdapter(ctx.agent ?? ctx.project.agent); // step 1; D-1410-DOCTOR-NO-PROJECT-1: the --agent id first, so a missing project is a row
  const runtime = runtimeInfo(host.env, ctx.signal); // #1350: under Bun one PATH node start, beside the checks
  const rows = await runDoctorChecks(ctx, adapter, host); // step 2
  const failed = rows.some((r) => r.status === "FAIL");
  // ADR-0019 D7: name the CLI command; setup when a row failed (it repairs and verifies), else doctor.
  // D-R38-PI-CMD-1 (#1312): Pi installs through `pi install` and has no global context-mode CLI; name Pi's own commands.
  const command = adapter.id === "pi" ? (failed ? NATIVE_INSTALL.pi[0] : PI_LIST_COMMAND)
    : adapter.id === "omp" ? ompCommand(rows, failed) // D-OMP-DOCTOR-1: OMP's own verbs, no context-mode CLI
    : `context-mode ${failed ? "setup" : "doctor"} --agents ${adapter.id}`;
  const input = { agent: adapter.id, rows, env: reportEnv(host.env), command };
  const envLine = environmentLine(ctx, adapter, host.env, bundleVersion(host.bundleDir), await runtime);
  const table = buildReport(input); // step 3
  let notes: string[] = [];
  if (failed) {
    try {
      notes = await writeIssueReport({ unsupported: adapter.installMode === "in-process" ? undefined : unsupportedHostOf({ clientName: ctx.clientInfo?.name, bundleDir: host.bundleDir, worktree: spawnDirOf(ctx), env: host.env }), ctx, adapter, env: host.env, bundleDir: host.bundleDir, rows, envLine, table });
    } catch (err) {
      notes = [`Report file: ${lineOf(err)}`]; // ADR-0010: doctor always answers
    }
  }
  // D-DOCTOR-FIX-1: one docs link (UTM) under the table, for the first row that needs a look.
  const look = rows.find((r) => r.status === "FAIL") ?? rows.find((r) => r.status !== "PASS");
  const docs = look === undefined ? [] : [DOCTOR_DOCS_LABEL + DOCTOR_DOCS_LINK(look.id)];
  // D-OMP-DOCTOR-1: OMP host-limit lines (ADR-0026 support matrix); the version is OMP's own when the host names it.
  const info = adapter.id === "omp" ? ompInfoLines(host.env, ctx.clientInfo?.version) : [];
  // D-REPLACE-TRIGGER-CONST-1: the retired CTX_REPLACE_TRIGGER_BYTES, when still set, gets one info line (never a row).
  const known = projectOrMissing(ctx);
  info.push(...replaceTriggerInfoLines(adapter.id, host.env, "missing" in known ? host.env.CLAUDE_PROJECT_DIR : known.project.worktree));
  const whole = [envLine, table, ...docs, ...info, ...notes].join("\n");
  const bytes = Buffer.byteLength(whole, "utf8");
  if (bytes <= REPORT_CAP) return { text: whole, isError: false, sandboxBytes: bytes }; // step 4
  // D-NO-LOSSY-CUT-1: over the cap, the whole report is stored first; the reply holds the FAIL rows and the pointer.
  // D-1410-DOCTOR-NO-PROJECT-1: with no project there is no store, so the whole report is the reply.
  const p = known;
  if ("missing" in p) return { text: whole, isError: false, sandboxBytes: bytes };
  const db = await openDb(p.project, { inCall: true }); // D-1457-AFTER-REPLY-1
  try {
    indexText(db, p.project, ctx.sessionId, REPORT_SOURCE_LABEL, whole, "text");
  } finally {
    closeDb(db);
  }
  const text = [envLine, buildReportHead(input), ...docs, ...info, ...notes].join("\n");
  return { text, isError: false, sandboxBytes: bytes };
}

/** D-OMP-DOCTOR-1: the closing command on OMP. A failed D3 names its OMP verb (install or enable); any other FAIL gets the
 *  install command, which OMP runs as a repair; all clear gets `omp plugin list`. */
function ompCommand(rows: DoctorRow[], failed: boolean): string {
  if (!failed) return OMP_LIST_COMMAND;
  const d3 = rows.find((r) => r.id === "D3" && r.status === "FAIL");
  return d3?.fixCommand ?? NATIVE_INSTALL.omp[0];
}

async function handler(_input: CtxDoctorInput, ctx: ToolContext): Promise<ToolReply> {
  return doctorReply(ctx, { env: process.env, bundleDir: ownBundleDir(), piCwd: ctx.piCwd }); // D-R38-PI-D7-1: Pi passes its ctx.cwd
}

export const ctxDoctor = Object.freeze({
  name: "ctx_doctor",
  schema: ctxDoctorSchema,
  readOnly: false, // D8 heal is the one write (ADR-0010)
  alwaysLoad: false,
  handler,
});
