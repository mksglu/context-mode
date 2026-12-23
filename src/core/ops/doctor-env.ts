// src/core/ops/doctor-env.ts — ctx_doctor environment rows: D1 version, D2 Node and node:sqlite, D6 MCP,
// D7 project and worktree, D10 enforcement mode.
// Spec: impl/07 §5 D1 D2 D6 D7 D10, ADR-0010; DEVIATIONS D-M5-arch-3, D-M5-arch-5, D-M5-C2-1, D-M5-U1-6, D-M5-D1-1,
// D-DOCTOR-D1-TAGS-1.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import {
  D1_CAUSE_JOIN, D1_DEFAULT_TAG, D1_DEV_BUILD_DETAIL, D1_GIT_CANCEL, D1_GIT_CHECK_FIX, D1_GIT_EXIT, D1_GIT_MISSING, D1_GIT_NO_START,
  D1_GIT_NO_TAG, D1_GIT_TIMEOUT, D1_LATEST_AHEAD, D1_LATEST_PASS, D1_LATEST_UNKNOWN, D1_LATEST_UPDATE, D1_NO_VERSION, D1_NPM_CHECK_FIX,
  D1_DIST_TAGS_PATH, D1_NPM_CAUSE_HEAD, D1_SOURCE_NPM_AT, NPM_DEFAULT_REGISTRY, NPM_GLOBAL_RC, NPMRC_FILE, D1_REGISTRY_URL,
  D1_NPM_ERROR, D1_NPM_HTTP, D1_NPM_NO_TAG, D1_NPM_TIMEOUT, D1_PACKAGE_FILE, D1_PREFIX, D1_PRERELEASE_SEP, D1_SOURCE_NPM, D1_SOURCE_TAGS,
  D10_DETAIL, D10_PERMISSION_DETAIL, D10_RULES_SKIPPED_DETAIL, D10_RULES_SKIPPED_FIX, D10_PERMISSION_FIX, D10_PERMISSION_MISSING_DETAIL, D11_PASS_DETAIL, D11_POSIX_DETAIL, D11_POSIX_FIX, D11_RUNTIME_DETAIL, D11_RUNTIME_FIX, D11_WIN_DETAIL, D11_WIN_FIX, D2_BUN_DETAIL, D2_NODE_DETAIL, D2_NODE_FIX, D2_PATH_NODE_DETAIL,
  D2_SQLITE_DETAIL, D2_SQLITE_FIX, D4_REASON_JOIN, D6_IN_PROCESS_DETAIL, D6_UNKNOWN_DETAIL, D7_DETAIL, D7_FIX, D7_NO_PROJECT_DETAIL, DOCTOR_FIX_UPGRADE, DOCTOR_NEEDS_PROJECT_DETAIL,
  DOCTOR_GIT_TIMEOUT_MS, DOCTOR_LABEL, DOCTOR_PASS_DETAIL, GIT_BIN, GIT_LS_REMOTE, GIT_LS_REMOTE_TAG_ARGS, GIT_NO_PROMPT_ENV, GIT_SHA_HEX_LEN,
  LS_REMOTE_FIELD_SEP, NODE_MIN, NODE_VERSION_PREFIX, NODE_VERSION_SEP, RELEASE_REPO_URL, RELEASE_TAG_PATTERN, RELEASE_TAG_REF_PREFIX,
  EXEC_LANGUAGES,
  SQLITE_MODULE,
} from "../contracts/constants.ts";
import type { AdapterRow, DoctorCheckId, DoctorRow, HostPermission, ProjectContext, ToolContext } from "../contracts/types.ts";
import { CtxError } from "../contracts/errors.ts";
import { findRuntime, lookupRuntime } from "../sandbox/runtimes.ts";
import { runProcess, type RunResult } from "../sandbox/spawn.ts";

function pass(id: DoctorCheckId, detail: string = DOCTOR_PASS_DETAIL): DoctorRow {
  return { id, label: DOCTOR_LABEL[id], status: "PASS", detail };
}
function unknown(id: DoctorCheckId, detail: string, fixCommand?: string): DoctorRow {
  return fixCommand === undefined ? { id, label: DOCTOR_LABEL[id], status: "UNKNOWN", detail } : { id, label: DOCTOR_LABEL[id], status: "UNKNOWN", detail, fixCommand };
}
function fail(id: DoctorCheckId, detail: string, fixCommand: string): DoctorRow {
  return { id, label: DOCTOR_LABEL[id], status: "FAIL", detail, fixCommand };
}
function warn(id: DoctorCheckId, detail: string, fixCommand: string): DoctorRow {
  return { id, label: DOCTOR_LABEL[id], status: "WARN", detail, fixCommand };
}

export interface VersionInput {
  bundleSha: string | undefined; // BUNDLE_SHA; undefined in dev/test builds (D-M5-arch-5)
  version: string | undefined;   // the installed version from <bundleDir>/package.json (bundleVersion)
  registryUrl: string;           // npmRegistryUrl().url (D1_REGISTRY_URL by default); read first (D-DOCTOR-D1-TAGS-1)
  registryHost?: string;         // #1645: the host of a configured registry, named in the row; undefined for registry.npmjs.org
  timeoutMs: number;             // DOCTOR_GIT_TIMEOUT_MS; one limit for the registry read and for git (each)
  env: Record<string, string>;   // live env: PATH finds git, HOME for its config
  cwd: string;
  signal: AbortSignal;
  updateCommand?: string;        // the agent's own update command (UPGRADE_HOST_COMMAND); default "run ctx_upgrade"
}

/** D-DOCTOR-D1-CAUSE-1: the version in <bundleDir>/package.json; no file or no string version is undefined. */
export function bundleVersion(bundleDir: string): string | undefined {
  try {
    const v: unknown = JSON.parse(readFileSync(join(bundleDir, D1_PACKAGE_FILE), "utf8")).version;
    return typeof v === "string" && v !== "" ? v : undefined;
  } catch {
    return undefined;
  }
}

/** The npm dist-tag of a version's channel: 2.0.0-next.26 -> "next", 2.0.0 -> "latest". */
export function channelOf(version: string): string {
  const at = version.indexOf(D1_PRERELEASE_SEP);
  if (at < 0) return D1_DEFAULT_TAG;
  const pre = version.slice(at + 1);
  const dot = pre.indexOf(".");
  const tag = dot < 0 ? pre : pre.slice(0, dot);
  return tag === "" ? D1_DEFAULT_TAG : tag;
}

function firstLine(b: Buffer): string {
  const text = b.toString("utf8").trim();
  const nl = text.indexOf("\n");
  return (nl < 0 ? text : text.slice(0, nl)).trim();
}

// The exact git cause, one line (D-DOCTOR-D1-CAUSE-1).
function gitCause(r: RunResult, timeoutMs: number): string {
  if (r.killed === "timeout") return D1_GIT_TIMEOUT(timeoutMs);
  if (r.killed === "cancel") return D1_GIT_CANCEL;
  if (r.exitCode === null) return D1_GIT_NO_START;
  return D1_GIT_EXIT(r.exitCode, firstLine(r.stderr));
}

type Latest = { ok: true; version: string } | { ok: false; cause: string };

/** D1 npm cause text (exported for the exact-string test, D-D1-CAUSE-SPACE-1). */
export function fetchCause(err: unknown, timeoutMs: number): string {
  const name = err instanceof Error ? err.name : "";
  if (name === "TimeoutError") return D1_NPM_TIMEOUT(timeoutMs);
  const cause = err instanceof Error && err.cause instanceof Error ? err.cause : err;
  const code = typeof cause === "object" && cause !== null && "code" in cause && typeof cause.code === "string" ? cause.code : "";
  const msg = cause instanceof Error ? cause.message : String(cause);
  // D-D1-CAUSE-SPACE-1: Node's refused fetch has code ECONNREFUSED and an empty message; join only the parts that exist.
  const parts = code !== "" && !msg.includes(code) ? [code, msg] : [msg];
  return D1_NPM_ERROR(parts.filter((part) => part !== "").join(" "));
}

// The latest version of the channel from the npm registry dist-tags (D-PRIVACY-NET-1 lists it).
async function npmLatest(url: string, tag: string, signal: AbortSignal, timeoutMs: number, host: string | undefined): Promise<Latest> {
  // #1645: a configured registry is named in its cause ("npm registry <host> answered HTTP 401").
  const named = (cause: string): string => host === undefined || !cause.startsWith(D1_NPM_CAUSE_HEAD) ? cause : `${D1_NPM_CAUSE_HEAD} ${host}${cause.slice(D1_NPM_CAUSE_HEAD.length)}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) });
    if (!res.ok) return { ok: false, cause: named(D1_NPM_HTTP(res.status)) };
    const body: unknown = await res.json();
    const v = typeof body === "object" && body !== null ? (body as Record<string, unknown>)[tag] : undefined;
    return typeof v === "string" && v !== "" ? { ok: true, version: v } : { ok: false, cause: named(D1_NPM_NO_TAG(tag)) };
  } catch (err) {
    return { ok: false, cause: named(fetchCause(err, timeoutMs)) };
  }
}

/** #1645: an npm config value from the env; npm reads npm_config_<name> in any case. */
function npmEnvConfig(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const want = `npm_config_${name}`;
  for (const [k, v] of Object.entries(env)) if (k.toLowerCase() === want && typeof v === "string" && v !== "") return v;
  return undefined;
}

/** #1645: ${NAME} (and ${NAME?}) in an .npmrc value reads the env, as npm does. */
function expandNpmrc(value: string, env: NodeJS.ProcessEnv): string {
  let out = "";
  let i = 0;
  for (;;) {
    const at = value.indexOf("${", i);
    const end = at < 0 ? -1 : value.indexOf("}", at + 2);
    if (end < 0) return out + value.slice(i);
    const name = value.slice(at + 2, end);
    out += value.slice(i, at) + (env[name.endsWith("?") ? name.slice(0, -1) : name] ?? "");
    i = end + 1;
  }
}

/** #1645: the last top-level `key=value` of an ini file (npmrc): comments and [section] keys skipped; undefined when
 *  the file or the key is missing. */
function npmrcValue(file: string, key: string, env: NodeJS.ProcessEnv): string | undefined {
  let text: string;
  try { text = readFileSync(file, "utf8"); } catch { return undefined; }
  let found: string | undefined;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith(";") || line.startsWith("#")) continue;
    if (line.startsWith("[")) break; // the keys after a section header belong to it
    const eq = line.indexOf("=");
    if (eq < 0 || line.slice(0, eq).trim() !== key) continue;
    let v = line.slice(eq + 1).trim();
    if (v.length >= 2 && (v[0] === '"' || v[0] === "'") && v.endsWith(v[0])) v = v.slice(1, -1);
    found = expandNpmrc(v, env);
  }
  return found === "" ? undefined : found;
}

/** #1645 D-1645-NPM-REGISTRY-1: the dist-tags URL of the registry npm installs from, and its host when it is not
 *  registry.npmjs.org. npm's order: the env, the user .npmrc (npm_config_userconfig), the global npmrc
 *  (npm_config_globalconfig, else <prefix>/etc/npmrc; prefix from the env, the user .npmrc, else the node install).
 *  Credentials in the URL are cut off: they are never sent by this read and never printed. Reads two small files. */
export function npmRegistryUrl(env: NodeJS.ProcessEnv, home: string, execPath: string = process.execPath, platform: NodeJS.Platform = process.platform): { url: string; host?: string } {
  const userRc = npmEnvConfig(env, "userconfig") ?? join(home, NPMRC_FILE);
  const prefix = npmEnvConfig(env, "prefix") ?? npmrcValue(userRc, "prefix", env) ?? (platform === "win32" ? dirname(execPath) : dirname(dirname(execPath)));
  const globalRc = npmEnvConfig(env, "globalconfig") ?? join(prefix, ...NPM_GLOBAL_RC);
  const configured = npmEnvConfig(env, "registry") ?? npmrcValue(userRc, "registry", env) ?? npmrcValue(globalRc, "registry", env);
  if (configured === undefined) return { url: D1_REGISTRY_URL };
  let u: URL;
  try { u = new URL(configured); } catch { return { url: D1_REGISTRY_URL }; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return { url: D1_REGISTRY_URL };
  u.username = "";
  u.password = "";
  u.search = "";
  u.hash = "";
  if (!u.pathname.endsWith("/")) u.pathname += "/";
  if (u.href === NPM_DEFAULT_REGISTRY) return { url: D1_REGISTRY_URL };
  return { url: u.href + D1_DIST_TAGS_PATH, host: u.host };
}

export interface ParsedVersion {
  core: [number, number, number]; // major.minor.patch
  pre: [] | [string] | [string, number]; // "" | "-next" | "-next.32"
}

function digits(s: string): boolean {
  if (s === "") return false;
  for (const ch of s) if (ch < "0" || ch > "9") return false;
  return true;
}

/** D-DOCTOR-D1-TAGS-1: "2.0.0-next.32" -> {core:[2,0,0], pre:["next",32]}; "1.0.169" -> pre []; any other shape is null. */
export function parseVersion(v: string): ParsedVersion | null {
  const at = v.indexOf(D1_PRERELEASE_SEP);
  const core = (at < 0 ? v : v.slice(0, at)).split(NODE_VERSION_SEP);
  if (core.length !== 3 || !core.every(digits)) return null;
  const nums: [number, number, number] = [Number(core[0]), Number(core[1]), Number(core[2])];
  if (at < 0) return { core: nums, pre: [] };
  const pre = v.slice(at + 1).split(NODE_VERSION_SEP);
  if (pre[0] === "" || digits(pre[0]) || pre.length > 2) return null;
  if (pre.length === 1) return { core: nums, pre: [pre[0]] };
  return digits(pre[1]) ? { core: nums, pre: [pre[0], Number(pre[1])] } : null;
}

function sign(n: number): -1 | 0 | 1 {
  return n < 0 ? -1 : n > 0 ? 1 : 0;
}

/** Numeric version order: major.minor.patch, then a release above its prereleases, then the prerelease name and number.
 *  null when either side does not parse. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 | null {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (x === null || y === null) return null;
  for (let k = 0; k < 3; k++) if (x.core[k] !== y.core[k]) return sign(x.core[k] - y.core[k]);
  if (x.pre.length === 0 || y.pre.length === 0) return sign(y.pre.length - x.pre.length);
  if (x.pre[0] !== y.pre[0]) return x.pre[0] < y.pre[0] ? -1 : 1;
  return sign((x.pre[1] ?? -1) - (y.pre[1] ?? -1));
}

// The highest release tag of the channel in `git ls-remote --tags --refs` output ("<sha>\t refs/tags/v<version>" lines).
function highestTag(stdout: string, tag: string): string | undefined {
  let best: string | undefined;
  for (const line of stdout.split("\n")) {
    const [sha, ref] = line.trim().split(LS_REMOTE_FIELD_SEP);
    if (sha === undefined || sha.length !== GIT_SHA_HEX_LEN || ref === undefined || !ref.startsWith(RELEASE_TAG_REF_PREFIX)) continue;
    const v = ref.slice(RELEASE_TAG_REF_PREFIX.length);
    if (parseVersion(v) === null || channelOf(v) !== tag) continue;
    if (best === undefined || compareVersions(v, best) === 1) best = v;
  }
  return best;
}

// The installed version vs the latest of its channel from one source. Unparseable versions fall back to equal-or-not.
function versionRow(head: string, installed: string, tag: string, source: string, latest: string, tail: string, update: string): DoctorRow {
  const cmp = compareVersions(installed, latest) ?? (installed === latest ? 0 : -1);
  if (cmp === 0) return pass("D1", head + D1_LATEST_PASS(tag, source) + tail);
  if (cmp > 0) return pass("D1", head + D1_LATEST_AHEAD(tag, source, latest) + tail);
  return warn("D1", head + D1_LATEST_UPDATE(tag, source, latest) + tail, update); // D-R49-DOCTOR-1339-1: an update works today, so WARN
}

// D1 (D-DOCTOR-D1-TAGS-1, D-DOCTOR-D1-CAUSE-1): the installed version vs the latest version of its channel (channelOf:
// "2.0.0-next.32" is next, "1.0.169" is latest), compared as numbers, never as commit shas: the bundle sha is the source
// commit and the release branch head is a CI-built commit, so the two never match. Order of sources:
//   1. npm dist-tag of the channel decides first: the user can only install what npm has (a tag can exist before or
//      without an npm publish, as v2.0.0-next.31 did).
//   2. Only when npm does not answer: the highest v* tag of the channel from `git ls-remote --tags --refs`, through the
//      git binary found on PATH (git.exe on Windows, started directly).
// Equal is PASS, lower is WARN with both versions and the agent's own update command, higher (a build ahead of the releases) is PASS naming
// both. Every detail starts with "<version> (<short sha>): " and names the exact cause of a source that failed. A dev
// build, no version, or no answer from either source is UNKNOWN with the command that checks it by hand, never FAIL
// (ADR-0010 D1). Never throws.
export async function checkVersion(i: VersionInput): Promise<DoctorRow> {
  if (i.bundleSha === undefined) return unknown("D1", D1_DEV_BUILD_DETAIL);
  const head = D1_PREFIX(i.version, i.bundleSha) + ": ";
  if (i.version === undefined) return unknown("D1", head + D1_LATEST_UNKNOWN + ", " + D1_NO_VERSION, D1_NPM_CHECK_FIX);
  const tag = channelOf(i.version);
  const update = i.updateCommand ?? DOCTOR_FIX_UPGRADE;
  const git = findRuntime(GIT_BIN, i.env); // found before the first await: a sync PATH lookup, read only if npm fails
  const npm = await npmLatest(i.registryUrl, tag, i.signal, i.timeoutMs, i.registryHost);
  if (npm.ok) return versionRow(head, i.version, tag, i.registryHost === undefined ? D1_SOURCE_NPM : D1_SOURCE_NPM_AT(i.registryHost), npm.version, "", update);
  let cause = D1_GIT_MISSING;
  if (git !== null) {
    const r = await runProcess([git, GIT_LS_REMOTE, ...GIT_LS_REMOTE_TAG_ARGS, RELEASE_REPO_URL, RELEASE_TAG_PATTERN], {
      cwd: i.cwd,
      env: { ...i.env, ...GIT_NO_PROMPT_ENV },
      signal: i.signal,
      timeoutMs: i.timeoutMs,
    });
    if (r.exitCode === 0 && r.killed === null) {
      const latest = highestTag(r.stdout.toString("utf8"), tag);
      if (latest !== undefined) return versionRow(head, i.version, tag, D1_SOURCE_TAGS, latest, D1_CAUSE_JOIN + npm.cause, update);
      cause = D1_GIT_NO_TAG(tag);
    } else {
      cause = gitCause(r, i.timeoutMs);
    }
  }
  return unknown("D1", head + D1_LATEST_UNKNOWN + ", " + npm.cause + D1_CAUSE_JOIN + cause, git === null ? D1_NPM_CHECK_FIX : D1_GIT_CHECK_FIX);
}

export interface NodeInput {
  nodeVersion: string;             // process.version, e.g. "v24.15.0"
  bunVersion: string | undefined;  // process.versions.bun
  pathNode?: Parameters<typeof runProcess>[1]; // #1448: under Bun, how to ask the PATH node (D-R44-OC-HOSTNODE-1) for its version
}

/** D-1448-BUN-NODE-1: the PATH node that runs ctx_execute and the MCP server when this process is Bun. */
async function pathNodeVersion(o: NodeInput["pathNode"]): Promise<{ version: string; file: string } | undefined> {
  if (o === undefined) return undefined;
  const file = findRuntime("javascript", o.env);
  if (file === null) return undefined;
  const r = await runProcess([file, "--version"], o);
  const version = r.stdout.toString("utf8").trim();
  return r.exitCode === 0 && version.startsWith(NODE_VERSION_PREFIX) ? { version, file } : undefined;
}

function numbers(v: string): number[] {
  const bare = v.startsWith(NODE_VERSION_PREFIX) ? v.slice(NODE_VERSION_PREFIX.length) : v;
  return bare.split(NODE_VERSION_SEP).map(Number);
}

function belowMin(version: string): boolean {
  const got = numbers(version);
  const min = numbers(NODE_MIN);
  for (let k = 0; k < min.length; k++) {
    const g = got[k] ?? 0;
    if (g !== min[k]) return g < min[k];
  }
  return false;
}

async function sqliteLoads(): Promise<boolean> {
  try {
    await import(SQLITE_MODULE);
    return true;
  } catch {
    return false;
  }
}

// D2: Node at or above NODE_MIN and node:sqlite loads. A Bun runtime is named on every status (ADR-0010 D2).
export async function checkNode(i: NodeInput): Promise<DoctorRow> {
  const node = i.bunVersion === undefined ? undefined : await pathNodeVersion(i.pathNode);
  const version = node?.version ?? i.nodeVersion;
  const bun = [...(node === undefined ? [] : [D2_PATH_NODE_DETAIL(node.version, node.file)]), ...(i.bunVersion === undefined ? [] : [D2_BUN_DETAIL(i.bunVersion)])];
  const withBun = (detail: string): string => [detail, ...bun].join(D4_REASON_JOIN);
  if (belowMin(version)) return fail("D2", withBun(D2_NODE_DETAIL(version, node?.file ?? process.execPath)), D2_NODE_FIX); // D-1530-NODE-FILE-1
  if (!(await sqliteLoads())) return fail("D2", withBun(D2_SQLITE_DETAIL), D2_SQLITE_FIX);
  return pass("D2", bun.length === 0 ? DOCTOR_PASS_DETAIL : bun.join(D4_REASON_JOIN));
}

// D6: client name and protocol version from the live request. Missing both is UNKNOWN, never FAIL (PRD §13).
// D-R49-DOCTOR-1339-3 (#1339): an in-process plugin (OpenCode, Pi, OMP) has no MCP session; the tool call that built this row
// ran inside the agent, which is the channel it checks, so that is a PASS that says so.
export function checkMcp(ctx: Pick<ToolContext, "clientInfo" | "protocolVersion">, adapter?: Pick<AdapterRow, "installMode">): DoctorRow {
  const named = ctx.clientInfo !== undefined && ctx.clientInfo.name !== "";
  const versioned = ctx.protocolVersion !== undefined && ctx.protocolVersion !== "";
  if (named || versioned) return pass("D6");
  return adapter?.installMode === "in-process" ? pass("D6", D6_IN_PROCESS_DETAIL) : unknown("D6", D6_UNKNOWN_DETAIL);
}

export interface ProjectInput {
  project: ProjectContext;
  adapter: Pick<AdapterRow, "id" | "projectSource">;
  piCwd: string | undefined; // Pi's ctx.cwd captured at plugin load; undefined for every other agent
}

// Pi: the resolved worktree must contain the live ctx.cwd (both realpaths).
function piCwdInside(worktree: string, piCwd: string | undefined): boolean {
  if (piCwd === undefined || !existsSync(piCwd)) return false;
  const rel = relative(worktree, realpathSync.native(piCwd));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

// D7: ctx.project.source equals the adapter's declared projectSource; for pi the worktree holds piCwd.
export function checkProject(i: ProjectInput): DoctorRow {
  const bad = fail("D7", D7_DETAIL(i.project.source), D7_FIX);
  if (i.project.source !== i.adapter.projectSource) return bad;
  if (i.adapter.projectSource === "pi:ctx.cwd" && !piCwdInside(i.project.worktree, i.piCwd)) return bad;
  return pass("D7");
}

/** D-1410-DOCTOR-NO-PROJECT-1 (ADR-0014 §1): the project, or the source kind NO_PROJECT named. Any other error stays thrown. */
export function projectOrMissing(ctx: Pick<ToolContext, "project">): { project: ProjectContext } | { missing: string } {
  try {
    return { project: ctx.project };
  } catch (err) {
    if (err instanceof CtxError && err.code === "NO_PROJECT") return { missing: String(err.vars.kind) };
    throw err;
  }
}

/** D7 when the project did not resolve: a FAIL that names the missing source, so ctx_doctor answers (D-1410-DOCTOR-NO-PROJECT-1). */
export function noProjectRow(kind: string): DoctorRow {
  return fail("D7", D7_NO_PROJECT_DETAIL(kind), D7_FIX);
}

/** A project-scoped check while the project did not resolve: UNKNOWN, D7 carries the cause (D-1410-DOCTOR-NO-PROJECT-1). */
export function needsProjectRow(id: DoctorCheckId): DoctorRow {
  return unknown(id, DOCTOR_NEEDS_PROJECT_DETAIL);
}

// D10: the adapter's denyChannel as row data, always PASS (D-M5-arch-3: no enforcement import).
// D-1331-OC-PERM-1 (#1331): an OpenCode plugin session also reports its permission wiring; "missing" is FAIL.
// D-1470-SETTINGS-SKIP-1 (#1470): a Claude Code settings file whose permission rules the hook skips is a WARN that names
// it while another file parses, a FAIL when no file parses (no rules apply).
export function checkMode(adapter: Pick<AdapterRow, "denyChannel">, hostPermission?: HostPermission, rules?: { bad: string[]; othersApply: boolean }): DoctorRow {
  if (rules !== undefined && rules.bad.length > 0) {
    const detail = D10_RULES_SKIPPED_DETAIL(adapter.denyChannel, rules.bad, rules.othersApply);
    return rules.othersApply ? warn("D10", detail, D10_RULES_SKIPPED_FIX(rules.bad)) : fail("D10", detail, D10_RULES_SKIPPED_FIX(rules.bad));
  }
  if (hostPermission === "missing") return fail("D10", D10_PERMISSION_MISSING_DETAIL, D10_PERMISSION_FIX);
  if (hostPermission === "wired") return pass("D10", D10_PERMISSION_DETAIL(adapter.denyChannel));
  return pass("D10", D10_DETAIL(adapter.denyChannel));
}

// D11 (D-VT-WINBASH-1): the shell ctx_execute and ctx_batch start. Windows: Git Bash from the installed Git; POSIX: sh on PATH.
// No shell is a FAIL, never a silent switch to another shell.
export function checkShell(env: NodeJS.ProcessEnv): DoctorRow {
  const win = process.platform === "win32";
  const shell = findRuntime("shell", env);
  if (shell !== null) return pass("D11", D11_PASS_DETAIL(shell, win));
  return win ? fail("D11", D11_WIN_DETAIL, D11_WIN_FIX) : fail("D11", D11_POSIX_DETAIL, D11_POSIX_FIX);
}

// D-1373-STAT-1: D11 also resolves each sandbox language. A language whose lookup finds nothing while a PATH candidate
// exists but cannot be read (the Windows Store app alias) is a WARN naming the language and the paths. A FAIL or WARN
// shell row stays as it is; a language that is simply not installed is not a finding.
export function checkRuntimes(env: NodeJS.ProcessEnv, shellRow: DoctorRow): DoctorRow {
  if (shellRow.status !== "PASS") return shellRow;
  for (const lang of EXEC_LANGUAGES) {
    if (lang === "shell") continue;
    const r = lookupRuntime(lang, env);
    if (r.found === null && r.unreadable.length > 0) return warn("D11", D11_RUNTIME_DETAIL(lang, r.unreadable), D11_RUNTIME_FIX(lang));
  }
  return shellRow;
}
