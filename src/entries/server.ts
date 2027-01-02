// impl/11 §5, impl/00 §5.1. MCP server entry; build/build.mjs bundles it as server.mjs with the prompt
// inlined (src/prompt/_generated.ts, impl/13 §2.2 step 3). M1 wires the store (DEVIATIONS D-M1-10,
// D-M1-11, D-M1-T10-1); adapters (M3) and the tool modules (M2-M5) come with their own milestones.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CLIENT_CAPABILITIES_META_KEY, McpServer, inputRequired, inputResponse, type ServerContext, type StandardSchemaWithJSON } from "@modelcontextprotocol/server";
import { serveStdio, StdioServerTransport, type StdioServerHandle } from "@modelcontextprotocol/server/stdio";
import { getAdapter } from "../adapters/table.ts";
import { AGENT_IDS, type AgentId } from "../core/contracts/agents.ts";
import {
  HOST_PID_ENV, HOST_SESSION_ENV, HOST_SESSION_META, INTERNAL_ERROR_LINE, NODE_MIN, OWNER_STOP_EXT, OWNERS_DIR_NAME, PROJECTS_DIR_NAME, RUN_SESSION_PREFIX, SERVER_KEY, TOOLS_TTL_MS,
  UPGRADE_STOP_DELAY_MS, DOCTOR_TOOL_NAME, PURGE_TOOL_NAME, JOURNAL_SKIPPED_LINE, JOURNAL_REPLY_WAIT_MS, ROOTS_TIMEOUT_MS, VSCODE_WORKSPACE_VAR, WORKSPACE_FOLDER_FLAG,
  COPILOT_SESSION_CWD_ENV,
} from "../core/contracts/constants.ts";
import { CtxError } from "../core/contracts/errors.ts";
import type { DbHandle, ProjectContext, ToolContext, ToolReply } from "../core/contracts/types.ts";
import { ownCallRow } from "../core/journal/append.ts";
import { journalWriter } from "../core/journal/writer.ts";
import { installExitGuard, requestDrain, type RequestDrain } from "../core/lifecycle/exit.ts";
import { ANY_PATH } from "../core/project/contain.ts";
import { resolveConfigDir } from "../core/project/config-dir.ts";
import { resolveProject, resolveProjectFrom } from "../core/project/resolve.ts";
import { ownBundleDir } from "../core/ops/bundle-dir.ts";
import { bundleVersion } from "../core/ops/doctor-env.ts";
import { unsupportedHostOf } from "../core/ops/unsupported-host.ts";
import { retentionPlan, sweepDeadProjects } from "../core/store/cleanup.ts";
import { closeDb, openDb } from "../core/store/db.ts";
import { readHostSession } from "../core/store/host-session.ts";
import { buildAfterReply, markUpkeep, settled } from "../core/store/deferred.ts";
import { upkeepJob } from "../core/store/upkeep.ts";
import { listLiveOwners, removeOwnerPid, writeOwnerPid } from "../core/store/owners.ts";
import { z } from "zod/v4";
import { TOOLS, checkCall, type RegisteredTool } from "../core/tools/registry.ts";
import { INSTRUCTIONS } from "../prompt/_generated.ts";
import { isEntry } from "./is-entry.ts";

export { INSTRUCTIONS };

// §5 step 1a-1d. Re-run per call (Assumption A3); no clientInfo read.
// #1641 D-1641-AGENT-ONCE-1: an unknown value is reported once per process, not on every call.
const reportedAgents = new Set<string>();
function resolveAgent(argv: readonly string[], env: NodeJS.ProcessEnv): AgentId | undefined {
  let afterFlag = false;
  for (const arg of argv) {
    if (afterFlag) {
      const known = AGENT_IDS.find((a) => a === arg);
      if (known === undefined && !reportedAgents.has(arg)) {
        reportedAgents.add(arg);
        console.error("context-mode: unknown --agent " + arg);
      }
      return known;
    }
    afterFlag = arg === "--agent";
  }
  if (env.CLAUDE_PROJECT_DIR !== undefined) return "claude-code";
  return undefined; // §5 step 1c-1d: a spawn-cwd agent also passes --agent at install; else unresolved
}

// #1642 D-1642-SERVER-VERSION-1: serverInfo names the installed version, the one in the bundle's own package.json (as
// ctx_doctor D1 reads it); "dev" only where there is none. Read once, at the first initialize.
let ownVersion: string | undefined;
function serverVersion(): string {
  ownVersion ??= bundleVersion(ownBundleDir()) ?? SERVER_DEV_VERSION;
  return ownVersion;
}
const SERVER_DEV_VERSION = "dev";

// §5 step 2a: compare dotted versions as numbers, not strings (numeric collation, no parsing).
const NUMERIC = new Intl.Collator("en", { numeric: true });
function versionAtLeast(have: string, min: string): boolean {
  const [lower] = [have, min].sort(NUMERIC.compare);
  return lower === min;
}

// D-CALL-SHAPE-1: the host gets the real JSON Schema (required, enums, descriptions kept); the SDK's own
// validation accepts every input, so a bad call reaches dispatch, which answers with one line that shows the exact call.
function passThrough(tool: RegisteredTool<unknown>): StandardSchemaWithJSON {
  const json = (): Record<string, unknown> => z.toJSONSchema(tool.schema, { target: "draft-2020-12", io: "input" }) as Record<string, unknown>;
  return {
    "~standard": {
      version: 1,
      vendor: "context-mode",
      validate: (value: unknown) => ({ value }),
      jsonSchema: { input: json, output: json },
    },
  } as unknown as StandardSchemaWithJSON;
}

// §5 step 2.
async function isDegraded(): Promise<boolean> {
  if (!versionAtLeast(process.versions.node, NODE_MIN)) return true;
  try {
    await import("node:sqlite");
    return false;
  } catch {
    return true;
  }
}

function metaString(meta: Record<string, unknown> | undefined, key: string): string | undefined {
  const v = meta?.[key];
  return typeof v === "string" && v !== "" ? v : undefined;
}

function metaNumber(meta: Record<string, unknown> | undefined, key: string): number | undefined {
  const v = meta?.[key];
  return typeof v === "number" && Number.isSafeInteger(v) ? v : undefined;
}

// D-CR2-SID-1: _meta.sessionId, else the host's own _meta session key (D-1411-ZCODE-SID-1: zcode session_id), else the
// session id the host put in the server env (the id its hooks journal under, so scope:"session" finds hook-indexed rows),
// else the process-local mcp:<serverId>.
// D-1531-CC-RESUME-SID-1: before the env value, the session the host process that spawned this server named in its latest
// SessionStart (`fromHostPid`, read only when no _meta key names one): after `claude --continue` or /clear the env value is
// a session the hooks never journal under.
export function sessionIdOf(meta: Record<string, unknown> | undefined, agent: AgentId | undefined, env: NodeJS.ProcessEnv, serverId: string,
  fromHostPid?: () => string | undefined): string {
  const fromMeta = metaString(meta, "sessionId");
  if (fromMeta !== undefined) return fromMeta;
  const metaKey = agent === undefined ? undefined : HOST_SESSION_META[agent];
  const fromHostMeta = metaKey === undefined ? undefined : metaString(meta, metaKey);
  if (fromHostMeta !== undefined) return fromHostMeta;
  const fromRecord = fromHostPid?.();
  if (fromRecord !== undefined) return fromRecord;
  const key = agent === undefined ? undefined : HOST_SESSION_ENV[agent];
  const fromHost = key === undefined ? undefined : env[key];
  if (typeof fromHost === "string" && fromHost !== "") return fromHost;
  return RUN_SESSION_PREFIX + serverId;
}

// D-1531-CC-RESUME-SID-1: the record of this server's parent process (the host), written by its SessionStart hook after this
// process started. No project (the handler reports that itself) or no record: undefined, and the env value applies.
function hostPidSession(agent: AgentId | undefined, projectOf: () => ProjectContext): string | undefined {
  if (agent === undefined || HOST_PID_ENV[agent] === undefined) return undefined;
  let projectDir: string;
  try {
    projectDir = projectOf().projectDir;
  } catch {
    return undefined;
  }
  return readHostSession(projectDir, process.ppid, performance.timeOrigin);
}

// D-C166-NATIVE-CWD-1: a plugin host starts this server in the plugin dir (Codex mcp.json "cwd": "."), so the spawn cwd
// is not the workspace. Codex 0.166 sends the workspace as _meta["codex/sandbox-state-meta"].sandboxCwd (a file URL) to
// a server that declares that experimental capability at initialize (roots is [], no workspace env: probed live).
const CODEX_SANDBOX_STATE_META = "codex/sandbox-state-meta";
const FILE_URL_PREFIX = "file:";

function workspaceFromMeta(meta: Record<string, unknown> | undefined): string | undefined {
  const state = meta?.[CODEX_SANDBOX_STATE_META];
  const cwd = typeof state === "object" && state !== null ? (state as Record<string, unknown>).sandboxCwd : undefined;
  if (typeof cwd !== "string" || cwd === "") return undefined;
  if (!cwd.startsWith(FILE_URL_PREFIX)) return cwd;
  try {
    return fileURLToPath(cwd);
  } catch {
    return undefined;
  }
}

// D-1398-HOST-ROOTS-1 (#1398): the folders the host granted this call besides the project, so ctx_index and
// ctx_execute(file=) accept what the host itself lets the agent use (#852: the boundary the host enforces), with no
// setting. Codex: the {type:"path"} entries with write access in sandbox-state-meta permissionProfile (--add-dir,
// writable_roots); the read-only disk root and the tmp specials grant nothing. Claude Code (2026-07-28): roots/list,
// asked as an MRTR input request only after a path fell outside the project (/add-dir, --add-dir, additionalDirectories).
const HOST_ROOTS_INPUT_KEY = "roots";
const WRITE_ACCESS = "write";
// D-1652-FULL-ACCESS-1 (#1652): Codex Full Access (sandbox_mode danger-full-access) sends the profile {type: "disabled"}: the
// host sets no file limit, so a single file outside the project is no way around one. "external" and "managed" are limits.
const NO_LIMIT_PROFILE = "disabled";

function grantedFromMeta(meta: Record<string, unknown> | undefined): string[] {
  const state = meta?.[CODEX_SANDBOX_STATE_META];
  const profile = typeof state === "object" && state !== null ? (state as { permissionProfile?: unknown }).permissionProfile : undefined;
  if (typeof profile === "object" && profile !== null && (profile as { type?: unknown }).type === NO_LIMIT_PROFILE) return [ANY_PATH];
  const fs = typeof profile === "object" && profile !== null ? (profile as { file_system?: unknown }).file_system : undefined;
  const entries = typeof fs === "object" && fs !== null ? (fs as { entries?: unknown }).entries : undefined;
  if (!Array.isArray(entries)) return [];
  const out: string[] = [];
  for (const e of entries as Array<{ path?: { type?: unknown; path?: unknown }; access?: unknown } | null>) {
    const path = e?.path;
    if (e?.access === WRITE_ACCESS && path?.type === "path" && typeof path.path === "string" && path.path !== "") out.push(path.path);
  }
  return out;
}

function grantedFromInput(responses: Record<string, unknown> | undefined): string[] | undefined {
  const view = inputResponse(responses, HOST_ROOTS_INPUT_KEY);
  if (view.kind !== "roots") return undefined;
  const out: string[] = [];
  for (const root of view.roots) {
    if (!root.uri.startsWith(FILE_URL_PREFIX)) continue;
    try {
      out.push(fileURLToPath(root.uri));
    } catch {
      // not a local file URL: grants nothing
    }
  }
  return out;
}

// D-1436-CC-SCRATCHPAD-1 (#1436): Claude Code gives each session a scratchpad folder outside the project, lets the agent
// read and write it with no prompt and tells it to keep temp files there, but does not list it in roots/list. Claude Code
// 2.1.331 makes it as <CLAUDE_CODE_TMPDIR or /tmp>/claude-<uid>/<project slug>/<session id>/scratchpad (mode 0700). The
// current session's scratchpad is a folder the host granted, by default with no setting; it is found by that structure
// (one entry under claude-<uid> that holds <session id>/scratchpad, a real folder this uid owns), never by a pattern.
// D-1491-CC-SHORT-SCRATCHPAD-1 (#1491): Claude Code 2.1.337 and later can make it as claude-<uid>/s/<12 digits>/scratchpad
// instead; the 12 digits are the host's own function of the session id (shortScratchpadId). The host keeps the long folder
// when it exists, so the long one is looked up first, then the short one, with the same real-folder and owner checks.
// Another session's scratchpad and the rest of the tmp root stay OUTSIDE_ROOT. A found folder is kept per process.
const CC_AGENT: AgentId = "claude-code";
const CC_SESSION_META = "claudecode/sessionId";
// D-1440-CC-SUBAGENT-1: the call id Claude Code puts in tools/call _meta; its PostToolUse hook carries the same tool_use_id.
const CC_CALL_META = "claudecode/toolUseId";
const CC_TMP_ENV = "CLAUDE_CODE_TMPDIR";
const CC_TMP_DEFAULT = "/tmp";
const CC_USER_DIR_PREFIX = "claude-";
const CC_SCRATCHPAD_DIR = "scratchpad";
const CC_SHORT_DIR = "s";
const CC_SHORT_ID_MOD = 10n ** 12n;
const CC_SHORT_ID_DIGITS = 12;
const scratchpads = new Map<string, string>();

function scratchpadOf(meta: Record<string, unknown> | undefined, env: NodeJS.ProcessEnv): string | undefined {
  const uid = process.getuid?.();
  const envKey = HOST_SESSION_ENV[CC_AGENT];
  const sid = metaString(meta, CC_SESSION_META) ?? (envKey === undefined ? undefined : env[envKey]);
  // #1633 D-1633-SCRATCHPAD-GUARD-1: a backslash is no Claude Code session id character (it is a separator on Windows).
  if (uid === undefined || sid === undefined || sid === "" || sid === "." || sid === ".." || sid.includes("/") || sid.includes("\\")) return undefined;
  const userDir = join(env[CC_TMP_ENV] || CC_TMP_DEFAULT, CC_USER_DIR_PREFIX + uid);
  const key = userDir + "\0" + sid;
  const hit = scratchpads.get(key);
  if (hit !== undefined) return hit;
  if (!ownDir(userDir, uid)) return undefined;
  // #1633 D-1633-SCRATCHPAD-GUARD-1: a user folder that cannot be listed (or is gone by now) holds no scratchpad.
  let slugs: string[];
  try {
    slugs = readdirSync(userDir);
  } catch {
    return undefined;
  }
  for (const slug of slugs) {
    const sessionDir = join(userDir, slug, sid);
    const dir = join(sessionDir, CC_SCRATCHPAD_DIR);
    if (!ownDir(dir, uid) || !ownDir(sessionDir, uid) || !ownDir(join(userDir, slug), uid)) continue;
    scratchpads.set(key, dir);
    return dir;
  }
  const shortDir = join(userDir, CC_SHORT_DIR);
  const idDir = join(shortDir, shortScratchpadId(sid));
  const dir = join(idDir, CC_SCRATCHPAD_DIR);
  if (!ownDir(dir, uid) || !ownDir(idDir, uid) || !ownDir(shortDir, uid)) return undefined;
  scratchpads.set(key, dir);
  return dir;
}

// Claude Code's own id for the short folder: sha256 of the lowercased session id, first 8 bytes as an unsigned big-endian
// integer, mod 10^12, padded with zeros to 12 digits.
function shortScratchpadId(sid: string): string {
  const n = createHash("sha256").update(sid.toLowerCase()).digest().readBigUInt64BE() % CC_SHORT_ID_MOD;
  return String(n).padStart(CC_SHORT_ID_DIGITS, "0");
}

// A real folder (not a link) that this uid owns: no step of the scratchpad path can lead elsewhere.
function ownDir(p: string, uid: number): boolean {
  try {
    const st = lstatSync(p);
    return st.isDirectory() && st.uid === uid;
  } catch {
    return false;
  }
}

// The SDK types the 2026-07-28 envelope as {}; the client capabilities ride in it under CLIENT_CAPABILITIES_META_KEY.
function listsRoots(envelope: object | undefined): boolean {
  const caps = (envelope as Record<string, unknown> | undefined)?.[CLIENT_CAPABILITIES_META_KEY];
  return typeof caps === "object" && caps !== null && (caps as { roots?: unknown }).roots !== undefined;
}

function realOrSame(p: string): string {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
}

/** D-VSCODE-ROOTS-1: true when argv names a real workspace folder (an unexpanded ${workspaceFolder} is not one). */
function hasWorkspaceFolder(argv: readonly string[]): boolean {
  const i = argv.indexOf(WORKSPACE_FOLDER_FLAG);
  const v = i < 0 ? undefined : argv[i + 1];
  return v !== undefined && v !== "" && v !== VSCODE_WORKSPACE_VAR;
}

/** D-VSCODE-ROOTS-1: the first file root the host lists, as a path; undefined when the host declares no roots,
 *  lists none, or does not answer within ROOTS_TIMEOUT_MS. */
async function workspaceFromRoots(server: McpServer): Promise<string | undefined> {
  if (server.server.getClientCapabilities()?.roots === undefined) return undefined;
  try {
    const { roots } = await server.server.listRoots(undefined, { timeout: ROOTS_TIMEOUT_MS });
    for (const root of roots) {
      if (root.uri.startsWith(FILE_URL_PREFIX)) return fileURLToPath(root.uri);
    }
  } catch (err) {
    console.error("context-mode: roots/list: " + (err instanceof Error ? err.message : String(err)));
  }
  return undefined;
}

/** The dir the project is resolved from: the host's workspace when it sent one, else the spawn cwd, never the dir this
 *  bundle runs from (that is the plugin cache dir, not a project): "" then, and resolveProject throws NO_PROJECT. */
export function workspaceCwdOf(meta: Record<string, unknown> | undefined, spawnCwd: string, script: string | undefined): string {
  const fromHost = workspaceFromMeta(meta);
  if (fromHost !== undefined) return fromHost;
  if (script === undefined || script === "") return spawnCwd;
  return realOrSame(spawnCwd) === realOrSame(dirname(script)) ? "" : spawnCwd;
}

/** D-1646-COPILOT-SESSION-CWD-1 (#1646): Copilot CLI starts a plugin's server in the plugin dir with no roots and no
 *  workspace in _meta; the session folder is COPILOT_SESSION_CWD. Only that host, only when the spawn cwd was the bundle. */
export function sessionCwdOf(agent: AgentId | undefined, env: NodeJS.ProcessEnv, cwd: string): string {
  return cwd === "" && agent === "copilot-cli" ? (env[COPILOT_SESSION_CWD_ENV] ?? "") : cwd;
}

// §5 step 7d: one line to the client, the stack to stderr only.
function errorReply(err: unknown): ToolReply {
  if (err instanceof CtxError) return { text: err.toLine(), isError: true, sandboxBytes: 0 };
  console.error(err);
  return { text: INTERNAL_ERROR_LINE, isError: true, sandboxBytes: 0 };
}

export async function startServer(argv: string[], env: NodeJS.ProcessEnv): Promise<void> {
  const serverId = randomUUID(); // 00 Assumption A8: process-local, generated once
  const degraded = await isDegraded();
  // §5 step 3: degraded mode serves ctx_doctor only (PRD §13).
  const tools = degraded ? TOOLS.filter((t) => t.name === "ctx_doctor") : TOOLS;

  // The server's own DB handles, one per project it has written to, opened on the first call for
  // that project (§5 step 6, 00 §5.1 step 5) and closed at shutdown (§5 step 9a). These hold
  // resources, not identity: the ProjectContext itself is resolved again on every call (§5 step 5b).
  const pending = new Map<string, Promise<DbHandle>>(); // dbPath -> open in progress or done
  const held: DbHandle[] = [];
  let cleaned = false; // D-M1-11: cleanup runs once per process, never on a timer
  // D-WIN-EXIT-2: the own-call rows, off the main thread. Its thread boots now (about 15 ms on its own thread, 0.2 ms
  // here), so the first call's row does not wait for it.
  const writer = journalWriter();
  if (!degraded) writer.start();

  // #1424 D-1424-UPKEEP-1: the store upkeep after the next reply, once per process and after each ctx_purge. A session with
  // a row since this process started is open (a resumed one has its first prompt there before the first ctx_* call).
  const startedAt = Date.now() - process.uptime() * 1000;
  function planUpkeep(project: ProjectContext, dbPath: string): void {
    const configDir = resolveConfigDir(process.env);
    const sole = (): boolean => listLiveOwners(configDir, project.projectKey).every((id) => id === serverId);
    markUpkeep(dbPath, upkeepJob(dbPath, retentionPlan(configDir, project.projectKey, startedAt), sole));
  }

  // §5 step 6b, D-M1-11, D-M1-T7-1: openDb, then the retention plan (before our own owner file, else
  // its live-owner check always sees us), then writeOwnerPid, then sweepDeadProjects.
  // D-1524-RETENTION-SET-1: the plan's deletes run after the reply, on the D-1457-AFTER-REPLY-1 worker.
  async function openOwn(project: ProjectContext): Promise<DbHandle> {
    const db = await openDb(project, { inCall: true }); // D-1457-AFTER-REPLY-1
    // D-M1-T3-5: the config dir comes from the process env, the same one resolveProject used.
    const configDir = resolveConfigDir(process.env);
    try {
      if (!cleaned) planUpkeep(project, db.path);
      writeOwnerPid(configDir, project.projectKey, serverId);
    } catch (err) {
      closeDb(db);
      throw err;
    }
    held.push(db);
    writer.open(db.path); // D-WIN-EXIT-2: the writer's connection opens while the first call runs
    if (!cleaned) {
      cleaned = true;
      sweepDeadProjects(configDir);
    }
    return db;
  }

  // ADR-0002 decision 3: a held handle whose path has vanished is a hard error, never a recreate.
  async function ownDb(project: ProjectContext): Promise<DbHandle> {
    let opening = pending.get(project.dbPath);
    if (opening === undefined) {
      opening = openOwn(project);
      pending.set(project.dbPath, opening);
      // A failed open leaves no entry, so the next call opens again (one attempt per call, no loop).
      opening.catch(() => pending.delete(project.dbPath));
    }
    const db = await opening;
    if (!existsSync(db.path)) throw new CtxError("DB_GONE");
    return db;
  }

  // impl/07 uninstall step 1 (D-M5-U7-3): <DATA_ROOT>/projects/<projectKey>/owners/<serverId>.stop.
  function stopMarker(configDir: string, projectKey: string): string {
    return join(configDir, PROJECTS_DIR_NAME, projectKey, OWNERS_DIR_NAME, serverId + OWNER_STOP_EXT);
  }
  // Only a project this server owns can carry its marker (uninstall marks live owners only).
  function stopRequested(): boolean {
    const configDir = resolveConfigDir(process.env);
    return held.some((db) => existsSync(stopMarker(configDir, db.projectKey)));
  }

  // impl/00 §5.2 step 5, ADR-0009 §0: one journal row per own call (D-M1-10).
  // D-WIN-EXIT-2: the row's COMMIT (one WAL fsync) runs on the writer thread, so stdin EOF never waits for it (GP9).
  async function journal(project: ProjectContext, ctx: ToolContext, name: string, reply: ToolReply): Promise<void> {
    const db = await ownDb(project);
    await settled(db.path); // D-1457-AFTER-REPLY-1: never the main thread in SQLite's busy wait on our own build
    await writer.append(db.path, ownCallRow(project, ctx, name, reply));
  }

  // #1614 D-1614-JOURNAL-WAIT-1: the reply waits for its row at most JOURNAL_REPLY_WAIT_MS. undefined: the row is
  // written (a failure rejects, as before); else { write } still in flight, which the caller follows (boxed: an async
  // function that returns a promise would wait for it).
  async function boundedWrite(write: Promise<void>): Promise<{ write: Promise<void> } | undefined> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<true>((resolve) => { timer = setTimeout(resolve, JOURNAL_REPLY_WAIT_MS, true); });
    const done = write.then(() => false as const);
    done.catch(() => {}); // a failure after the bound is logged by the caller, never an unhandled rejection
    try {
      return (await Promise.race([done, late])) ? { write } : undefined;
    } finally {
      clearTimeout(timer);
    }
  }

  // §5 steps 5-7: stateless dispatch; ToolContext is built fresh from each request.
  function dispatch(server: McpServer, tool: RegisteredTool<unknown>) {
    return async (input: unknown, req: ServerContext) => {
      const meta = req.mcpReq._meta as Record<string, unknown> | undefined;
      const agent = resolveAgent(argv, env);
      // D-VSCODE-ROOTS-1: VS Code (user mcp.json, spawn cwd HOME) names the workspace only in roots/list. Asked on
      // each call, so a folder the user opens later is the project of the next call.
      const fromRoots = agent === "vscode" && !hasWorkspaceFolder(argv) ? await workspaceFromRoots(server) : undefined;
      const callArgv = fromRoots === undefined ? argv : [...argv, WORKSPACE_FOLDER_FLAG, fromRoots];
      // D-1398-HOST-ROOTS-1: Codex sends its grants on every call; Claude Code's roots arrive on the MRTR retry.
      const fromInput = grantedFromInput(req.mcpReq.inputResponses);
      const granted = [...grantedFromMeta(meta), ...(fromInput ?? [])];
      // D-1436-CC-SCRATCHPAD-1: looked up only when a tool reads hostRoots (a path= / file= call), at most once per call.
      let hostRoots: readonly string[] | undefined;
      const hostRootsOf = (): readonly string[] | undefined => {
        if (hostRoots === undefined) {
          const scratchpad = agent === CC_AGENT ? scratchpadOf(meta, env) : undefined;
          hostRoots = scratchpad === undefined ? granted : [...granted, scratchpad];
        }
        return hostRoots.length === 0 ? undefined : hostRoots;
      };
      // §5 step 6a, 7a: resolved lazily, at most once per call, never cached across calls.
      let cwd: string | undefined;
      const cwdOf = (): string => (cwd ??= sessionCwdOf(agent, env, workspaceCwdOf(meta, process.cwd(), process.argv[1])));
      // D-1529-PI-SERVER-CWD-1 (#1529): pi and omp declare pi:ctx.cwd; on the MCP route the dir the server works in is
      // that ctx.cwd (the one source the hook path passes too). "" (the bundle dir) stays missing: NO_PROJECT.
      const piSource = agent !== undefined && getAdapter(agent).projectSource === "pi:ctx.cwd";
      const piCwdOf = (): string | undefined => (piSource && cwdOf() !== "" ? cwdOf() : undefined);
      let project: ProjectContext | undefined;
      const projectOf = (): ProjectContext => {
        // D-1458-ZED-CWD-1: a known MCP-only host (UNSUPPORTED_HOSTS, e.g. Zed) has no --agent; its project is the spawn folder.
        if (agent === undefined && unsupportedHostOf({ clientName: server.server.getClientVersion()?.name }) === undefined) throw new CtxError("NO_PROJECT", { kind: "--agent" });
        const src = { env, argv: callArgv, cwd: cwdOf(), piCwd: piCwdOf() };
        project ??= agent === undefined ? resolveProjectFrom("spawn-cwd", "gemini", src) : resolveProject(agent, src);
        return project;
      };
      const ctx: ToolContext = {
        get project(): ProjectContext {
          return projectOf();
        },
        ...(agent === undefined ? {} : { agent }), // D-1410-DOCTOR-NO-PROJECT-1
        get piCwd(): string | undefined {
          return piCwdOf(); // D-1529-PI-SERVER-CWD-1: D7 compares the worktree against it (D-R38-PI-D7-1)
        },
        get hostRoots(): readonly string[] | undefined {
          return hostRootsOf(); // D-1398-HOST-ROOTS-1, D-1436-CC-SCRATCHPAD-1
        },
        sessionId: sessionIdOf(meta, agent, env, serverId, () => hostPidSession(agent, projectOf)),
        turn: metaNumber(meta, "turn") ?? 0,
        ...(agent === CC_AGENT && metaString(meta, CC_CALL_META) !== undefined ? { callId: metaString(meta, CC_CALL_META) } : {}),
        signal: req.mcpReq.signal,
        clientInfo: server.server.getClientVersion(),
        protocolVersion: server.server.getNegotiatedProtocolVersion() ?? "",
      };
      // D-CALL-SHAPE-1: the SDK passes the input through (see passThrough); the check and its one-line error live here.
      let reply: ToolReply;
      const checked = checkCall(tool, input);
      if (!checked.ok) {
        reply = { text: checked.line, isError: true, sandboxBytes: 0 };
      } else {
        try {
          reply = await tool.handler(checked.data, ctx);
        } catch (err) {
          reply = errorReply(err);
        }
      }
      // D-1398-HOST-ROOTS-1: a path outside the project on a host that lists its roots (2026-07-28 envelope) asks once
      // for them; the host retries the same call with the answer. A call inside the project never gets here.
      if (reply.outsideRoot === true && fromInput === undefined && listsRoots(req.mcpReq.envelope)) {
        return inputRequired({ inputRequests: { [HOST_ROOTS_INPUT_KEY]: inputRequired.listRoots() } });
      }
      // impl/07 uninstall step 1, D-M5-R1-1: a call that left this server's own stop marker (ctx_upgrade
      // mode "uninstall") writes no journal row (the project data is going away) and ends the process
      // UPGRADE_STOP_DELAY_MS after the reply is written.
      if (stopRequested()) {
        setTimeout(stopSelf, UPGRADE_STOP_DELAY_MS);
        return { content: [{ type: "text" as const, text: reply.text }], isError: reply.isError };
      }
      // D-M1-T10-1: degraded mode has no node:sqlite, and an unresolved project has no DB, so
      // neither writes a row (a handler that needs the project already surfaced NO_PROJECT).
      // A failure on a resolved project (DB_GONE, DB_CORRUPT, busy) becomes the call's result.
      if (!degraded) {
        let resolved: ProjectContext | undefined;
        try {
          resolved = projectOf();
        } catch (err) {
          console.error("context-mode: no journal row: " + (err instanceof Error ? err.message : String(err)));
        }
        if (resolved !== undefined) {
          try {
            const dbPath = resolved.dbPath;
            // D-1457-AFTER-REPLY-1, D-1524-RETENTION-SET-1: a pending state index and the first open's retention run
            // after this reply, on a worker thread.
            const report = (err: unknown): void => console.error("context-mode: after-reply store step: " + (err instanceof Error ? err.message : String(err)));
            const after = (): void => buildAfterReply(dbPath, report);
            const inFlight = await boundedWrite(journal(resolved, ctx, tool.name, reply));
            if (tool.name === PURGE_TOOL_NAME && !reply.isError) {
              try {
                planUpkeep(resolved, dbPath);
              } catch (err) {
                report(err); // the rows are gone and the reply says so; only the space waits for the next start
              }
            }
            if (inFlight === undefined) after();
            else {
              console.error(`context-mode: the journal writer did not answer in ${JOURNAL_REPLY_WAIT_MS} ms; the ${tool.name} reply goes out, its row follows`);
              inFlight.write.then(after, (err) => console.error(`context-mode: the ${tool.name} journal row failed after its reply: ` + (err instanceof Error ? err.message : String(err))));
            }
          } catch (err) {
            // D-ORPHAN-WAL-1, ADR-0010 "doctor always answers": a doctor reply that cannot be journaled stays the
            // reply, with one line that says the row was skipped. Every other tool returns the failure.
            reply = tool.name === DOCTOR_TOOL_NAME ? { ...reply, text: reply.text + "\n" + JOURNAL_SKIPPED_LINE(errorReply(err).text) } : errorReply(err);
          }
        }
      }
      return { content: [{ type: "text" as const, text: reply.text }], isError: reply.isError };
    };
  }

  // §5 step 4. One factory serves both eras through the SDK's own negotiation: initialize (2025-xx)
  // and server/discover (2026-07-28) answer from the same INSTRUCTIONS bytes (ADR-0007 d3, GS9).
  function createServer(): McpServer {
    const server = new McpServer(
      { name: SERVER_KEY, version: serverVersion() }, // #1642 D-1642-SERVER-VERSION-1
      {
        instructions: INSTRUCTIONS,
        capabilities: { experimental: { [CODEX_SANDBOX_STATE_META]: {} } },
        cacheHints: {
          "tools/list": { ttlMs: TOOLS_TTL_MS, cacheScope: "public" },
          "server/discover": { ttlMs: TOOLS_TTL_MS, cacheScope: "public" },
        },
      },
    );
    for (const tool of tools) {
      server.registerTool(
        tool.name,
        {
          description: tool.description,
          // zod 3.25 `zod/v4` has no ~standard.jsonSchema type; the SDK converts it with z.toJSONSchema (DEVIATIONS).
          inputSchema: passThrough(tool),
          ...(tool.readOnly ? { annotations: { readOnlyHint: true } } : {}),
          ...(tool.alwaysLoad ? { _meta: { "anthropic/alwaysLoad": true } } : {}),
        },
        dispatch(server, tool),
      );
    }
    return server;
  }

  // §5 step 9, then step 10 (stdio last). No other timer (§5 step 9c).
  let handle: StdioServerHandle | undefined;
  // §5 step 9a, impl/02 §7.2: removeOwnerPid, best-effort (never blocks shutdown).
  // D-M5-R1-1: the server also removes its own stop marker, so owners/ holds no file of a dead server.
  // D-WIN-EXIT-1: no closeDb here. Its checkpoint and the last-connection close are sync fsyncs on the main thread, and a
  // slow disk took 0.38-4.9 s there, past GP9 "exit < 2 s". Every commit is FULL-synced into the WAL, so the SIGTERM
  // that follows loses nothing: the next open replays the WAL, and the next writer's close or auto-checkpoint merges it.
  let down = false;
  function shutdown(): void {
    if (down) return;
    down = true;
    for (const db of held) {
      try {
        const configDir = resolveConfigDir(process.env);
        removeOwnerPid(configDir, db.projectKey, serverId);
        rmSync(stopMarker(configDir, db.projectKey), { force: true });
      } catch (err) {
        console.error(err);
      }
    }
    handle?.close().catch((err: unknown) => console.error(err));
  }
  // D-M5-R1-1: the uninstall stop takes the same path as stdin EOF (impl/11 §4 steps 2-3).
  function stopSelf(): void {
    shutdown();
    process.kill(process.pid, "SIGTERM");
  }
  // D-1561-EXIT-DRAIN-1 (#1561): off a TTY the transport reads a copy of stdin that ends only when the guard stops the
  // server, so a request read before EOF still gets its reply (the SDK transport closes on stdin 'end' and then refuses
  // every send). The drain sees each message read and each one written.
  const isTTY = process.stdin.isTTY === true;
  const drain = isTTY ? undefined : requestDrain();
  installExitGuard({ onShutdown: shutdown, isTTY, ...(drain === undefined ? {} : { drain }) });
  // #1581 D-1581-TRANSPORT-LOST-1: a transport that closes under the server (a frame over the SDK's read cap, a stdout
  // error) can send nothing more and stops reading stdin, so stdin 'end' would never come: the server stops itself, as
  // on EOF, and the cause goes to stderr.
  const onerror = (err: Error): void => console.error("context-mode: MCP transport: " + err.message);
  const lost = (): void => { if (!down) stopSelf(); };
  handle = serveStdio(createServer, drain === undefined ? { onerror } : { onerror, transport: drainedTransport(drain, lost) });

  // §5 step 11: the promise is the server's lifetime.
  await new Promise<void>((resolve) => process.once("exit", () => resolve()));
}

/** D-1561-EXIT-DRAIN-1: the stdio transport over a copy of stdin that does not end with it (shutdown closes the transport),
 *  telling the drain about every message read and written. */
function drainedTransport(drain: RequestDrain, lost: () => void): StdioServerTransport {
  const { PassThrough } = process.getBuiltinModule("node:stream") as typeof import("node:stream");
  const input = new PassThrough();
  process.stdin.pipe(input, { end: false });
  const wire = new StdioServerTransport(input, process.stdout);
  let onmessage: StdioServerTransport["onmessage"];
  Object.defineProperty(wire, "onmessage", {
    configurable: true,
    get: () => (onmessage === undefined ? undefined : read),
    set: (fn: StdioServerTransport["onmessage"]) => { onmessage = fn; },
  });
  // #1581 D-1581-TRANSPORT-LOST-1: after the SDK's own close handler, the server stops.
  let onclose: StdioServerTransport["onclose"];
  Object.defineProperty(wire, "onclose", {
    configurable: true,
    get: () => closed,
    set: (fn: StdioServerTransport["onclose"]) => { onclose = fn; },
  });
  const closed = (): void => {
    try {
      onclose?.();
    } finally {
      lost();
    }
  };
  const read: NonNullable<StdioServerTransport["onmessage"]> = (message) => {
    drain.read(message);
    onmessage?.(message);
  };
  const send = wire.send.bind(wire);
  wire.send = (message) => send(message).finally(() => drain.sent(message));
  return wire;
}

// The bundle (server.mjs) is the process entry, so import.meta.main is true there; a unit test that
// imports this module for INSTRUCTIONS does not start the server (DEVIATIONS D-M2-R1-1).
if (isEntry(import.meta.main, process.argv[1], fileURLToPath(import.meta.url))) {
  const [, , ...cliArgs] = process.argv; // node <server.mjs> <args...>
  await startServer(cliArgs, process.env);
}
