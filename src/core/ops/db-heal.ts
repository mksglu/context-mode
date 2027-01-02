// impl/07 §5 step 7, ADR-0010 D8 (the one doctor write), impl/02 §7 owners.ts, impl/02 A-S3.
// Runs only after D8's integrity_check sub-check failed. Sole live owner -> healLossless; else, or if
// healLossless throws -> rename context.db, -wal, -shm aside as <file>.<ts>.bak and recreate via openDb.
// #1585 D-1585-HEAL-IN-PLACE-1: healLossless works on context.db itself, under SQLite's write lock; no file is swapped.
import { existsSync, mkdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  D8_HEALED_LOSSLESS_DETAIL,
  D8_HEALED_RECREATE_DETAIL,
  D8_ORPHAN_HEALED_DETAIL,
  D8_ORPHAN_HEALED_FIX,
  D8_ORPHAN_MOVE_FAILED,
  ORPHAN_DIR_PREFIX,
  DB_SIBLING_SUFFIXES,
  DB_TIMEOUT_MS,
  HEAL_BACKUP_SUFFIX,
  HEAL_TS_SEP,
  INTEGRITY_OK,
  PRAGMA_INTEGRITY_CHECK,
  SQLITE_BUSY_CODE,
  SQLITE_MODULE,
  SQLITE_PRIMARY_CODE_MASK,
} from "../contracts/constants.ts";
import { CtxError } from "../contracts/errors.ts";
import { renameWithRetry } from "./atomic-file.ts";
import type { OrphanFile } from "../contracts/constants.ts";
import type { DoctorRow, ProjectContext } from "../contracts/types.ts";
import { closeDb, openDb } from "../store/db.ts";
import { settled } from "../store/deferred.ts";
import { listLiveOwners } from "../store/owners.ts";

export interface HealD8Input {
  project: ProjectContext;
  configDir: string; // resolveConfigDir(env): owners/ lives under <configDir>/projects/<projectKey>
  serverId: string;  // this server's owner file stem
  row: DoctorRow;    // D8 row whose integrity_check sub-check failed
}

function integrityOk(rows: unknown[]): boolean {
  return rows.length === 1 && (rows[0] as { integrity_check: unknown }).integrity_check === INTEGRITY_OK;
}

/**
 * Lossless heal, in place (#1585 D-1585-HEAL-IN-PLACE-1): REINDEX rebuilds every index from its table rows (a broken
 * index is the usual integrity_check failure), VACUUM rebuilds the file's pages, integrity_check confirms. Each step
 * holds SQLite's write lock on context.db itself, so a row that another connection commits meanwhile (a hook, an
 * in-process host, a second server) waits for the lock and lands in the healed store. No file is copied, renamed or
 * removed, so no connection is left on a removed file (the copy-and-rename heal lost those rows). Throws on any failure.
 */
export async function healLossless(dbPath: string): Promise<void> {
  if (!existsSync(dbPath)) throw new CtxError("DB_GONE"); // never creates a store
  const { DatabaseSync } = (await import(SQLITE_MODULE)) as typeof import("node:sqlite");
  const db = new DatabaseSync(dbPath, { timeout: DB_TIMEOUT_MS });
  try {
    db.exec("REINDEX");
    db.exec("VACUUM");
    if (!integrityOk(db.prepare(PRAGMA_INTEGRITY_CHECK).all())) throw new CtxError("DB_CORRUPT");
  } finally {
    db.close();
  }
}

/** Rename context.db, -wal, -shm aside as <file>.<ts>.bak; returns <ts> (UTC epoch ms, impl/02 A-S12). */
function renameAside(dbPath: string): string {
  const ts = String(Date.now());
  for (const suffix of DB_SIBLING_SUFFIXES) {
    const file = dbPath + suffix;
    if (existsSync(file)) renameWithRetry(file, file + HEAL_TS_SEP + ts + HEAL_BACKUP_SUFFIX);
  }
  return ts;
}

/**
 * impl/07 §5 step 7. "This process holds the WAL checkpoint ownership" = this server is the only live
 * owner (DEVIATIONS D-M5-D5-1). Returns the updated D8 row; the input row is not changed.
 */
export async function healD8(input: HealD8Input): Promise<DoctorRow> {
  const { project, configDir, serverId, row } = input;
  const live = listLiveOwners(configDir, project.projectKey);
  if (live.length === 1 && live[0] === serverId) {
    // #1424 D-1424-UPKEEP-1: this server's own upkeep may hold the lock (the VACUUM of an old store: 14 s for 1.5 GB). Behind
    // it the heal would fail as busy and start an empty store in place of one it can heal.
    await settled(project.dbPath);
    try {
      await healLossless(project.dbPath);
      const { fixCommand: _omit, ...rest } = row; // PASS rows carry no fix
      return { ...rest, status: "PASS", detail: D8_HEALED_LOSSLESS_DETAIL };
    } catch (err) {
      // A lock that someone else still holds says nothing about the file: the store stays, the next ctx_doctor tries again.
      if ((((err as { errcode?: number }).errcode ?? 0) & SQLITE_PRIMARY_CODE_MASK) === SQLITE_BUSY_CODE) return row;
      // impl/07 §5 step 7: "or if healLossless itself throws" -> rename aside and recreate
    }
  }
  const ts = renameAside(project.dbPath);
  closeDb(await openDb(project));
  return { ...row, status: "FAIL", detail: D8_HEALED_RECREATE_DETAIL(ts) };
}

// "2026-11-03T12:01:02.345Z" -> "20261103T120102Z": no ":" (Windows file names), sorts by time.
function utcStamp(now: Date): string {
  return now.toISOString().slice(0, 19).replaceAll("-", "").replaceAll(":", "") + "Z";
}

/** A new folder <projectDir>/orphan-<UTC stamp>/ (a "-<n>" suffix when that second is taken). */
function makeOrphanDir(projectDir: string): string {
  const base = join(projectDir, ORPHAN_DIR_PREFIX + utcStamp(new Date()));
  for (let n = 1; ; n += 1) {
    const dir = n === 1 ? base : base + "-" + String(n);
    try {
      mkdirSync(dir);
      return dir;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
}

/**
 * D-ORPHAN-WAL-1, ADR-0010 D8 (the one doctor write): context.db is missing and its -wal/-shm are left. Each file
 * moves whole and unchanged (rename, same folder tree) into a new orphan-<UTC>/ folder; then openDb starts a new
 * context.db. Nothing is deleted or cut (D-NO-TRUNCATE-1). A failed move keeps the row's own text plus the cause.
 */
export async function healOrphan(project: ProjectContext, files: readonly OrphanFile[], row: DoctorRow): Promise<DoctorRow> {
  const moved: OrphanFile[] = [];
  let dir = "";
  try {
    dir = makeOrphanDir(dirname(project.dbPath));
    for (const f of files) {
      const to = join(dir, basename(f.path));
      renameWithRetry(f.path, to);
      moved.push({ path: to, bytes: f.bytes });
    }
    closeDb(await openDb(project));
  } catch (err) {
    const cause = err instanceof CtxError ? err.toLine() : err instanceof Error ? err.message : String(err);
    const at = moved.length > 0 ? D8_ORPHAN_HEALED_DETAIL(dir, moved, project.dbPath) : row.detail;
    return { ...row, detail: D8_ORPHAN_MOVE_FAILED(at, cause) };
  }
  return { ...row, status: "FAIL", detail: D8_ORPHAN_HEALED_DETAIL(dir, moved, project.dbPath), fixCommand: D8_ORPHAN_HEALED_FIX };
}
