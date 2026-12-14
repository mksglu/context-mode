// impl/02 §8, A-S1, A-S2, A-S7, ADR-0002 decision 4, DECISIONS-r9 V22, DEVIATIONS D-M1-11, D-M1-T7-1.
// cleanupProject: row retention + size cap inside the open project's own DB.
// sweepDeadProjects: whole-project delete; the live-PID check and the delete decision run in one
// BEGIN IMMEDIATE (#880 race class). Never on a timer: the caller runs both once (D-M1-11).
// D-1457-SWEEP-READ-5: the sweep reads another project's store as it is (only its own server runs schema steps), and
// keeps a store whose files changed inside the window without opening it.
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import {
  DB_FILE_NAME,
  DB_SHM_SUFFIX,
  DB_TIMEOUT_MS,
  DB_WAL_SUFFIX,
  MS_PER_DAY,
  PROJECT_DEAD_IDLE_DAYS,
  PROJECTS_DIR_NAME,
  RETENTION_IDLE_DAYS,
  RETENTION_SIZE_CAP_BYTES,
  SCHEMA_VERSION,
} from "../contracts/constants.ts";
import { CtxError } from "../contracts/errors.ts";
import type { DbHandle } from "../contracts/types.ts";
import { closeDb, withWrite } from "./db.ts";
import { setChunkDeletes } from "./fts.ts";
import { listLiveOwners } from "./owners.ts";
import { applyMigrations } from "./schema.ts";

/** One retention statement and its bound values; the after-reply worker runs the same list (store/deferred.ts). */
export interface RetentionStatement { sql: string; args: number[] }

const GONE = "temp.retention_gone";
const DELETE_SOURCES = "DELETE FROM sources WHERE id IN (SELECT id FROM " + GONE + ")";
// Step 4 (D-R4-RETENTION-1: the source bytes and the line units' bytes): after the step 2 ids, the oldest accessed_ts
// first while the bytes left are over the cap, the same sources the one-by-one loop took.
// b: the bytes of each id left (a line unit whose source is gone still counts in the total, as before).
const SIZE_CAP = `WITH b AS (SELECT id, SUM(n) AS n FROM (
    SELECT id, bytes_total AS n FROM sources UNION ALL SELECT source_id, LENGTH(CAST(body AS BLOB)) FROM line_units
  ) WHERE id NOT IN (SELECT id FROM ${GONE}) GROUP BY id),
t AS (SELECT COALESCE(SUM(n), 0) AS total FROM b)
INSERT INTO ${GONE} SELECT id FROM (
  SELECT s.id AS id, t.total - COALESCE(SUM(b.n)
    OVER (ORDER BY s.accessed_ts, s.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS left_bytes
  FROM b JOIN sources s ON s.id = b.id CROSS JOIN t
) WHERE left_bytes > ?`;

// D-1524-RETENTION-SET-1 (#1524, reported by @Lcstyle): impl/02 §8.1 as set passes. Steps 2 and 4 put the ids in a temp
// table; step 3 deletes their chunks, trigram rows and line units with one pass per table, then the source rows.
// The one-by-one form scanned each FTS table once per expired source (12-18 minutes on a large store).
export function retentionStatements(now: number): RetentionStatement[] {
  return [
    { sql: "CREATE TEMP TABLE IF NOT EXISTS retention_gone(id INTEGER PRIMARY KEY)", args: [] },
    { sql: "DELETE FROM " + GONE, args: [] },
    { sql: "INSERT INTO " + GONE + " SELECT id FROM sources WHERE accessed_ts < ?", args: [now - RETENTION_IDLE_DAYS * MS_PER_DAY] },
    { sql: SIZE_CAP, args: [RETENTION_SIZE_CAP_BYTES] },
    ...setChunkDeletes(GONE).map((sql) => ({ sql, args: [] })),
    { sql: DELETE_SOURCES, args: [] },
    { sql: "DROP TABLE " + GONE, args: [] },
  ];
}

/** D-M1-11, D-M1-T7-1: the retention of the open project, or none while it has a live owner (a live owner keeps every
 *  session warm: no row maps a session to a server). The server asks before it writes its own owner file. */
export function retentionPlan(configDir: string, projectKey: string): RetentionStatement[] | undefined {
  return listLiveOwners(configDir, projectKey).length > 0 ? undefined : retentionStatements(Date.now());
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
function sweepOne(configDir: string, projectKey: string, cutoff: number): boolean {
  const dir = join(configDir, PROJECTS_DIR_NAME, projectKey);
  const dbPath = join(dir, DB_FILE_NAME);
  if (changedSince(dbPath, cutoff)) return false;
  const db = openForSweep(dbPath, projectKey);
  let dead: boolean;
  try {
    dead = withWrite(db, (h) => listLiveOwners(configDir, projectKey).length === 0 && lastAccess(h.raw) < cutoff);
  } finally {
    closeDb(db);
  }
  if (dead) rmSync(dir, { recursive: true, force: true });
  return dead;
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
