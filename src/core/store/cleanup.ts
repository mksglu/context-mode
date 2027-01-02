// impl/02 §8, A-S1, A-S2, A-S7, ADR-0002 decision 4, DECISIONS-r9 V22, DEVIATIONS D-M1-11, D-M1-T7-1.
// retentionPlan, cleanupProject: row retention + size cap inside the open project's own DB (the work: store/upkeep.ts).
// sweepDeadProjects: whole-project delete; the live-PID check and the delete decision run in one
// BEGIN IMMEDIATE (#880 race class). Never on a timer: the caller runs both once (D-M1-11).
// D-1457-SWEEP-READ-5: the sweep reads another project's store as it is (only its own server runs schema steps), and
// keeps a store whose files changed inside the window without opening it.
import { existsSync, readdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import {
  DB_FILE_NAME,
  DB_SHM_SUFFIX,
  DB_TIMEOUT_MS,
  DB_WAL_SUFFIX,
  MS_PER_DAY,
  PROJECT_DEAD_IDLE_DAYS,
  PROJECT_SWEEP_ASIDE_INFIX,
  PROJECTS_DIR_NAME,
  SCHEMA_VERSION,
} from "../contracts/constants.ts";
import { CtxError } from "../contracts/errors.ts";
import type { DbHandle } from "../contracts/types.ts";
import { closeDb, withWrite } from "./db.ts";
import { hostSessions } from "./host-session.ts";
import { isLive, listLiveOwners, liveOwnersSince } from "./owners.ts";
import { applyMigrations } from "./schema.ts";
import { upkeep } from "./upkeep.ts";
import type { RetentionPolicy, Slice, SliceRows } from "./upkeep.ts";

/** D-M1-11, D-M1-T7-1, D-1559-RETENTION-SESSION-1 (#1559, reported by @keparlak): PRD §4 and ADR-0010 keep a row warm while
 *  ITS session is still open, not while any server of the project runs. Open: a session a live host's record names, one in
 *  `sessions`, and one with a row since the oldest live owner started, or since `since` (the caller's own start) when that
 *  is earlier. The server asks before it writes its own owner file. Every byte counts in the size cap. */
export function retentionPlan(configDir: string, projectKey: string, since: number = Number.MAX_SAFE_INTEGER, sessions: readonly string[] = []): RetentionPolicy {
  const projectDir = join(configDir, PROJECTS_DIR_NAME, projectKey);
  const open = hostSessions(projectDir).filter((h) => isLive(h.pid)).map((h) => h.session);
  return { now: Date.now(), since: Math.min(since, liveOwnersSince(configDir, projectKey) ?? since), sessions: [...sessions, ...open] };
}

/** impl/02 §8.1: the upkeep of the open project (store/upkeep.ts) in place, each write slice in its own withWrite. The MCP
 *  server and the in-process journal run the same slices on a worker thread after a reply (upkeepJob). */
export function cleanupProject(db: DbHandle, configDir: string): { deletedSources: number; deletedProject: boolean } {
  const run = (h: DbHandle, slice: Slice): SliceRows => slice.steps.map((s) => h.raw.prepare(s.sql).all(...(s.args ?? []))) as SliceRows;
  const job = upkeep(retentionPlan(configDir, db.projectKey));
  let next = job.next();
  while (next.done !== true) {
    const slice = next.value;
    if (slice.mode === "rewrite") next = job.next([]); // not here: only upkeepJob knows when no one waits for the store
    else next = job.next(slice.mode === "write" ? withWrite(db, (h) => run(h, slice)) : run(db, slice));
  }
  // A-S7: the open project itself is never deleted here; sweepDeadProjects owns that.
  return { deletedSources: next.value, deletedProject: false };
}

function userVersion(raw: DatabaseSync): number {
  return (raw.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
}

// §8.2 step 2: openDb-equivalent access, synchronous (D-M1-T7-1). Same checks as impl/02 §6.1
// steps 4-7; the caller already passed openDb's Node gate for its own project.
// D-1457-SWEEP-READ-5: no schema step runs on a store that exists (the sweep reads only version 1 columns), so the
// sweep never builds an index or writes a schema change in a store it does not own. A file SQLite makes here
// (user_version 0, no rows) gets the schema as before; a store newer than this build is skipped (SCHEMA_STALE).
function openForSweep(dbPath: string, projectKey: string): DbHandle {
  if (!existsSync(dbPath) && (existsSync(dbPath + DB_WAL_SUFFIX) || existsSync(dbPath + DB_SHM_SUFFIX))) {
    throw new CtxError("DB_GONE");
  }
  const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite") | undefined;
  if (sqlite === undefined) throw new CtxError("NO_SQLITE");
  const raw = new sqlite.DatabaseSync(dbPath, { timeout: DB_TIMEOUT_MS });
  try {
    // D-1457-AFTER-REPLY-1: the sweep runs in the server's first call; every schema step waits for that project's
    // own server. The age check reads no index.
    const found = userVersion(raw);
    if (found === 0) applyMigrations(raw, 0);
    else if (found > SCHEMA_VERSION) throw new CtxError("SCHEMA_STALE", { found, want: SCHEMA_VERSION });
  } catch (err) {
    raw.close();
    throw err;
  }
  return { raw, projectKey, path: dbPath };
}

// D-M1-11: last access = MAX(sources.accessed_ts, events.created_at); an empty project = 0.
function lastAccess(raw: DatabaseSync): number {
  const row = raw
    .prepare(
      "SELECT MAX(COALESCE((SELECT MAX(accessed_ts) FROM sources), 0), COALESCE((SELECT MAX(created_at) FROM events), 0)) AS t",
    )
    .get() as { t: number };
  return row.t;
}

// D-1457-SWEEP-READ-5: every write to a store moves the main file's or the WAL's mtime, so a store whose files
// changed inside the window is in use. A missing file counts as never changed.
function changedSince(dbPath: string, cutoff: number): boolean {
  return [dbPath, dbPath + DB_WAL_SUFFIX].some((f) => (statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0) >= cutoff);
}

// §8.2 steps 2-4 for one project. The live-PID check and the age check run inside one
// BEGIN IMMEDIATE; a live owner, any age, means keep (V22). The directory goes after closeDb
// (step 4 order: Windows cannot delete an open file). D-1457-SWEEP-READ-5: a store in use by file time is kept
// before any open; only a store idle by file time gets the full check.
// D-SWEEP-REOPEN-1: a hook or a server may open the store after that check releases the lock. The directory is renamed
// aside first (a later open makes a new store under the key), then checked again there; it goes back when the second
// check finds a row written since, a live owner, or another open connection.
function sweepOne(configDir: string, projectKey: string, cutoff: number): boolean {
  const dir = join(configDir, PROJECTS_DIR_NAME, projectKey);
  const dbPath = join(dir, DB_FILE_NAME);
  if (changedSince(dbPath, cutoff)) return false;
  if (!deadStore(dbPath, configDir, projectKey, cutoff)) return false;
  const aside = dir + PROJECT_SWEEP_ASIDE_INFIX + String(process.pid);
  try {
    renameSync(dir, aside);
  } catch {
    return false; // a file another process holds open (Windows), or the directory moved: kept
  }
  let dead = false;
  try {
    dead = deadStore(join(aside, DB_FILE_NAME), configDir, projectKey, cutoff);
  } finally {
    if (!dead && !existsSync(dir)) renameSync(aside, dir);
  }
  if (dead) rmSync(aside, { recursive: true, force: true });
  return dead;
}

// No live owner and no access since cutoff, under the write lock; D-SWEEP-REOPEN-1: and no other connection open after
// this one closed (the last connection to close removes the WAL file, so a WAL file left means another has the store).
// D-1656-SWEEP-NO-STORE-1: a folder with none of the store files (made by hand, or a hook's pending/ spool before the
// first store open) is no store to judge: kept, and no file is made there. Orphan -wal/-shm still throw DB_GONE.
function deadStore(dbPath: string, configDir: string, projectKey: string, cutoff: number): boolean {
  if (![dbPath, dbPath + DB_WAL_SUFFIX, dbPath + DB_SHM_SUFFIX].some((f) => existsSync(f))) return false;
  const db = openForSweep(dbPath, projectKey);
  let dead: boolean;
  try {
    dead = withWrite(db, (h) => listLiveOwners(configDir, projectKey).length === 0 && lastAccess(h.raw) < cutoff);
  } finally {
    closeDb(db);
  }
  return dead && !existsSync(dbPath + DB_WAL_SUFFIX);
}

/** impl/02 §8.2: delete whole projects with no live owner and no access for PROJECT_DEAD_IDLE_DAYS. */
export function sweepDeadProjects(configDir: string): string[] {
  let entries;
  try {
    entries = readdirSync(join(configDir, PROJECTS_DIR_NAME), { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
  const cutoff = Date.now() - PROJECT_DEAD_IDLE_DAYS * MS_PER_DAY;
  const deleted: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      if (sweepOne(configDir, entry.name, cutoff)) deleted.push(entry.name);
    } catch (err) {
      // §8.2 errors: a corrupt or busy project is skipped, never deleted; the loop goes on.
      console.error("context-mode: cleanup skipped project " + entry.name + ": " + (err as Error).message);
    }
  }
  return deleted;
}
