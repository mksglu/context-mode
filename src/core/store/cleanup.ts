// impl/02 §8, A-S1, A-S2, A-S7, ADR-0002 decision 4, DECISIONS-r9 V22, DEVIATIONS D-M1-11, D-M1-T7-1.
// cleanupProject: row retention + size cap inside the open project's own DB.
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
  RETENTION_IDLE_DAYS,
  RETENTION_SIZE_CAP_BYTES,
  SCHEMA_VERSION,
} from "../contracts/constants.ts";
import { CtxError } from "../contracts/errors.ts";
import type { DbHandle } from "../contracts/types.ts";
import { closeDb, withWrite } from "./db.ts";
import { LAYOUT_SWEEP, setChunkDeletes } from "./fts.ts";
import { hostSessions } from "./host-session.ts";
import { isLive, listLiveOwners, liveOwnersSince } from "./owners.ts";
import { applyMigrations } from "./schema.ts";

/** One retention statement and its bound values; the after-reply worker runs the same list (store/deferred.ts). */
export interface RetentionStatement { sql: string; args: (number | string)[] }

const GONE = "temp.retention_gone";
const DELETE_SOURCES = "DELETE FROM sources WHERE id IN (SELECT id FROM " + GONE + ")";
// Step 4 (D-R4-RETENTION-1: the source bytes and the line units' bytes): after the step 2 ids, the oldest accessed_ts
// first while the bytes left are over the cap, the same sources the one-by-one loop took.
// b: the bytes of each id left (a line unit whose source is gone still counts in the total, as before).
// `where`: which sources the cap may take (D-1559-RETENTION-SESSION-1: under a live owner, only the cold sessions').
const sizeCap = (where: string): string => `WITH b AS (SELECT id, SUM(n) AS n FROM (
    SELECT id, bytes_total AS n FROM sources UNION ALL SELECT source_id, LENGTH(CAST(body AS BLOB)) FROM line_units
  ) WHERE id NOT IN (SELECT id FROM ${GONE}) GROUP BY id),
t AS (SELECT COALESCE(SUM(n), 0) AS total FROM b)
INSERT INTO ${GONE} SELECT id FROM (
  SELECT s.id AS id, t.total - COALESCE(SUM(b.n)
    OVER (ORDER BY s.accessed_ts, s.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS left_bytes
  FROM b JOIN sources s ON s.id = b.id CROSS JOIN t${where}
) WHERE left_bytes > ?`;

// D-1559-RETENTION-SESSION-1 (#1559, reported by @keparlak): PRD §4 and ADR-0010 keep a row warm while ITS session is
// still open, not while any server of the project runs. Many agents in one repo share one store, and some owner pid was
// nearly always live, so the old project-wide gate never let retention run (3.5 GB in a month). With a live owner, the
// warm sessions go in a temp table: a session a live host's record names, and a session with a row since the oldest live
// owner started (sources by idx_sources_accessed; events by a binary search over seq, the rowid, as accessed_at grows
// with it, then the rows from there on, NOT INDEXED so the planner takes the rowid range: 0.5 ms on 1M events, where
// a time filter scans them all in 0.9 s). #1586 D-1586-WARM-APPLIED-1: accessed_at is when the row reached the store;
// created_at of a spooled row is when the hook took it (older, at a later seq), so the search never reads created_at. Steps 2 and 4 then take only the other sessions' sources; the size cap still
// counts every byte, so the cold sessions go first, oldest accessed first.
const WARM = "temp.retention_warm";
const NOT_WARM = " session_id NOT IN (SELECT session_id FROM " + WARM + ")";
const WARM_EVENTS = `WITH RECURSIVE bs(lo, hi) AS (
  SELECT (SELECT MIN(seq) FROM events), (SELECT MAX(seq) FROM events) + 1
  UNION ALL
  SELECT
    CASE WHEN (SELECT accessed_at FROM events WHERE seq >= (lo + hi) / 2 ORDER BY seq LIMIT 1) >= ?1 THEN lo ELSE (lo + hi) / 2 + 1 END,
    CASE WHEN (SELECT accessed_at FROM events WHERE seq >= (lo + hi) / 2 ORDER BY seq LIMIT 1) >= ?1 THEN (lo + hi) / 2 ELSE hi END
  FROM bs WHERE lo < hi
)
INSERT OR IGNORE INTO ${WARM} SELECT session_id FROM events NOT INDEXED
WHERE seq >= (SELECT lo FROM bs WHERE lo >= hi) AND accessed_at >= ?1`;

// D-1524-RETENTION-SET-1 (#1524, reported by @Lcstyle): impl/02 §8.1 as set passes. Steps 2 and 4 put the ids in a temp
// table; step 3 deletes their chunks, trigram rows and line units with one pass per table, then the source rows.
// The one-by-one form scanned each FTS table once per expired source (12-18 minutes on a large store).
// `warm` (D-1559-RETENTION-SESSION-1): with a live owner, the sessions it keeps out of steps 2 and 4.
export function retentionStatements(now: number, warm?: { since: number; sessions: string[] }): RetentionStatement[] {
  const idle = now - RETENTION_IDLE_DAYS * MS_PER_DAY;
  const select: RetentionStatement[] = warm === undefined
    ? [
        { sql: "INSERT INTO " + GONE + " SELECT id FROM sources WHERE accessed_ts < ?", args: [idle] },
        { sql: sizeCap(""), args: [RETENTION_SIZE_CAP_BYTES] },
      ]
    : [
        { sql: "CREATE TEMP TABLE IF NOT EXISTS retention_warm(session_id TEXT PRIMARY KEY)", args: [] },
        { sql: "DELETE FROM " + WARM, args: [] },
        { sql: "INSERT OR IGNORE INTO " + WARM + " SELECT value FROM json_each(?)", args: [JSON.stringify(warm.sessions)] },
        { sql: "INSERT OR IGNORE INTO " + WARM + " SELECT session_id FROM sources WHERE accessed_ts >= ?", args: [warm.since] },
        { sql: WARM_EVENTS, args: [warm.since] },
        { sql: "INSERT INTO " + GONE + " SELECT id FROM sources WHERE accessed_ts < ? AND" + NOT_WARM, args: [idle] },
        { sql: sizeCap(" WHERE s." + NOT_WARM.slice(1)), args: [RETENTION_SIZE_CAP_BYTES] },
        { sql: "DROP TABLE " + WARM, args: [] },
      ];
  return [
    { sql: "CREATE TEMP TABLE IF NOT EXISTS retention_gone(id INTEGER PRIMARY KEY)", args: [] },
    { sql: "DELETE FROM " + GONE, args: [] },
    ...select,
    ...setChunkDeletes(GONE).map((sql) => ({ sql, args: [] })),
    { sql: DELETE_SOURCES, args: [] },
    { sql: LAYOUT_SWEEP, args: [] },
    { sql: "DROP TABLE " + GONE, args: [] },
  ];
}

/** D-M1-11, D-M1-T7-1, D-1559-RETENTION-SESSION-1: the retention of the open project. With a live owner, the sessions
 *  still open stay warm (a live host's record, or a row since the oldest live owner started). The server asks before
 *  it writes its own owner file. */
export function retentionPlan(configDir: string, projectKey: string): RetentionStatement[] | undefined {
  const now = Date.now();
  const since = liveOwnersSince(configDir, projectKey);
  if (since === undefined) return retentionStatements(now);
  const projectDir = join(configDir, PROJECTS_DIR_NAME, projectKey);
  const sessions = hostSessions(projectDir).filter((h) => isLive(h.pid)).map((h) => h.session);
  return retentionStatements(now, { since, sessions });
}

/** impl/02 §8.1: row-level retention, all inside one withWrite. The MCP server runs the same statements after its
 *  first reply (D-1524-RETENTION-SET-1). */
export function cleanupProject(db: DbHandle, configDir: string): { deletedSources: number; deletedProject: boolean } {
  return withWrite(db, (h) => {
    let deletedSources = 0;
    for (const s of retentionPlan(configDir, h.projectKey) ?? []) {
      const changes = Number(h.raw.prepare(s.sql).run(...s.args).changes);
      if (s.sql === DELETE_SOURCES) deletedSources = changes;
    }
    // A-S7: the open project itself is never deleted here; sweepDeadProjects owns that.
    return { deletedSources, deletedProject: false };
  });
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
