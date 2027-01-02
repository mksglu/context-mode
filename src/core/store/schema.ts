// impl/02 §5 (DDL version 1 + applyMigrations), DEVIATIONS D-M5-arch-2 (version 2: cost dedup index), DEVIATIONS D-M1-4 (columns = JournalRow / SourceRow),
// DECISIONS-r9 M14 (table names), M16 (sources.created_at), V24 (tokenizer), DECISIONS-r6 D3 ('decision' kind).
import type { DatabaseSync } from "node:sqlite";
import { DB_TIMEOUT_MS, SCHEMA_VERSION as SCHEMA_VERSION_CONST } from "../contracts/constants.ts";
import { CtxError } from "../contracts/errors.ts";

export const SCHEMA_VERSION: number = SCHEMA_VERSION_CONST;

// Connection pragmas. They run before BEGIN IMMEDIATE, never inside it: SQLite ignores
// `PRAGMA journal_mode = WAL` inside a transaction (DEVIATIONS D-M1-T4-1).
// busy_timeout first so a concurrent opener waits instead of failing on the WAL switch.
const PRAGMAS = `
PRAGMA busy_timeout = ${DB_TIMEOUT_MS};
PRAGMA journal_mode = WAL;
`;

// The one tokenizer literal (DECISIONS-r9 V24): the chunks table below and rankTexts' scratch table
// (store/fts.ts) both use it, so the in-memory BM25 tokenizes exactly as the store does.
// D-SEARCH-3: porter stemming over unicode61 (V24 Cyrillic and diacritics support kept; porter only
// stems ASCII English words and passes other tokens through unchanged).
export const FTS_TOKENIZE = "tokenize = 'porter unicode61 remove_diacritics 2'";

// The version-1 tokenizer, frozen: the version-1 DDL below must never change (step 3 replaces the table).
const FTS_TOKENIZE_V1 = "tokenize = 'unicode61 remove_diacritics 2'";

// Version 1. Future versions append their own step to MIGRATIONS; never edit this block.
// "SessionDB" = events; "ContentStore" = sources + chunks (DECISIONS-r9 M14).
export const DDL: string = `
CREATE TABLE IF NOT EXISTS events (
  seq            INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id     TEXT NOT NULL,
  worktree       TEXT NOT NULL,
  agent          TEXT NOT NULL,
  kind           TEXT NOT NULL CHECK (kind IN ('prompt','edit','cmd','toolerr','index','cost','decision')),
  tool           TEXT,
  key            TEXT,
  path           TEXT,
  ok             INTEGER,
  exit_code      INTEGER,
  bytes          INTEGER,
  body           TEXT,
  turn           INTEGER NOT NULL,
  sandbox_bytes  INTEGER NOT NULL DEFAULT 0,
  returned_bytes INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL,
  accessed_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_session_kind_seq ON events(session_id, kind, seq);
CREATE INDEX IF NOT EXISTS idx_events_session_kind_key_seq ON events(session_id, kind, key, seq);

CREATE TABLE IF NOT EXISTS sources (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id  TEXT NOT NULL,
  worktree    TEXT NOT NULL,
  agent       TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('path','content','url')),
  label       TEXT NOT NULL,
  bytes_total INTEGER NOT NULL,
  chunk_count INTEGER NOT NULL,
  created_ts  INTEGER NOT NULL,
  created_at  TEXT NOT NULL,
  accessed_ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sources_accessed ON sources(accessed_ts);

CREATE VIRTUAL TABLE IF NOT EXISTS chunks USING fts5(
  source_id UNINDEXED,
  session_id UNINDEXED,
  worktree UNINDEXED,
  agent UNINDEXED,
  ord UNINDEXED,
  body,
  ${FTS_TOKENIZE_V1}
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

// Version 2 (DEVIATIONS D-M5-arch-2, impl/06 A-stats-dedup-mechanism): one `cost` row per
// (session_id, turn). appendEvent writes cost rows with INSERT OR IGNORE against this index.
// No dedup step before it: no v1 code path wrote `cost` rows, so a v1 DB holds none.
export const DDL_V2: string = `
CREATE UNIQUE INDEX IF NOT EXISTS idx_events_cost_session_turn ON events(session_id, turn) WHERE kind = 'cost';
`;

// Version 3 (D-SEARCH-3): chunks gets a `title` column (the md heading path, "" when none) and the
// porter tokenizer. FTS5 has no ALTER for either, so the table is rebuilt; every row is copied.
export const DDL_V3: string = `
CREATE VIRTUAL TABLE chunks_v3 USING fts5(
  source_id UNINDEXED,
  session_id UNINDEXED,
  worktree UNINDEXED,
  agent UNINDEXED,
  ord UNINDEXED,
  body,
  title,
  ${FTS_TOKENIZE}
);
INSERT INTO chunks_v3(rowid, source_id, session_id, worktree, agent, ord, body, title)
  SELECT rowid, source_id, session_id, worktree, agent, ord, body, '' FROM chunks;
DROP TABLE chunks;
ALTER TABLE chunks_v3 RENAME TO chunks;
`;

// Version 4 (D-SEARCH-4): a contentless trigram table for identifiers, paths and partial words. Same
// rowid as the chunks row it indexes; ftsInsert and deleteSourceChunks (store/fts.ts) keep the two in
// step through the FTS5 'delete' command with the chunk's own text (a plain DELETE on a contentless_delete
// table leaves a junk lastInsertRowid on the connection, which node:sqlite cannot convert). chunks_vocab reads the porter index's terms for typo correction.
export const DDL_V4: string = `
CREATE VIRTUAL TABLE chunks_tri USING fts5(
  body,
  title,
  tokenize = 'trigram',
  content = ''
);
INSERT INTO chunks_tri(rowid, body, title) SELECT rowid, body, title FROM chunks;
CREATE VIRTUAL TABLE chunks_vocab USING fts5vocab(chunks, 'row');
`;

// Version 5 (r3-ledger): line units of stored tool outputs (index/units.ts), one FTS row per unit, linked
// to the sources row. Recall after a compaction ranks them with one query instead of scanning a large row.
export const DDL_V5: string = `
CREATE VIRTUAL TABLE line_units USING fts5(
  body,
  source_id UNINDEXED,
  session_id UNINDEXED,
  ord UNINDEXED,
  ${FTS_TOKENIZE}
);
`;

// Version 6 (D-PATH-LABEL-1): a path source label has one spelling, forward slashes. Windows wrote "data\\x.html"
// before; those rows are renamed in place (no row or chunk is touched), so every stored source stays findable.
// content and url labels keep their text.
export const DDL_V6: string = `
UPDATE sources SET label = replace(label, char(92), '/') WHERE kind = 'path' AND instr(label, char(92)) > 0;
`;

// Version 7 (D-1401-UNITS-SPAN-1, #1401): the rowid span of each source's line units, so recall reads only this
// session's units (line_units.session_id is UNINDEXED: a MATCH ranked every unit of every session). Existing units
// get their span from one pass over line_units; every unit stays.
export const DDL_V7: string = `
ALTER TABLE sources ADD COLUMN unit_lo INTEGER;
ALTER TABLE sources ADD COLUMN unit_hi INTEGER;
CREATE INDEX IF NOT EXISTS idx_sources_session ON sources(session_id, id);
UPDATE sources SET unit_lo = g.lo, unit_hi = g.hi
  FROM (SELECT source_id, MIN(rowid) AS lo, MAX(rowid) AS hi FROM line_units GROUP BY source_id) AS g
  WHERE g.source_id = sources.id;
`;

// Version 8 (D-1437-STATS-ROW-1, #1437): the subagent type of a host call, so ctx_stats shows it under its host.
// NULL = a main-session call (every existing row); a plain ADD COLUMN, no row is touched.
export const DDL_V8: string = `
ALTER TABLE events ADD COLUMN subagent TEXT;
`;

// Version 9 (D-1440-CC-SUBAGENT-1, #1440): the host's call id of an own ctx_* call (Claude Code tool_use_id). The MCP
// server sees no subagent marker; the PostToolUse hook of the same call does, and names the subagent on this row.
// NULL on every existing row; a plain ADD COLUMN and a partial index, no row is touched.
export const DDL_V9: string = `
ALTER TABLE events ADD COLUMN call_id TEXT;
CREATE INDEX IF NOT EXISTS idx_events_call_id ON events(call_id) WHERE call_id IS NOT NULL;
`;

// Version 10 (D-1457-LEAN-READ-2, #1457): the state block read (readStateRows) walks one session's rows in seq order
// from this index alone (kind, ok, path and turn are in it), so it reads no row body and needs no sort. Built once from
// the existing rows; no row is touched.
export const DDL_V10: string = `
CREATE INDEX IF NOT EXISTS idx_events_session_seq_state ON events(session_id, seq, kind, ok, path, turn);
`;

// Version 11 (D-1505-RECALL-READ-1, #1505): the recall read (readRecallRows) takes the newest rows of the other sessions
// of this worktree from this index alone (session_id and kind are in it), so it reads no row body it drops. Built once
// from the existing rows; no row is touched.
export const DDL_V11: string = `
CREATE INDEX IF NOT EXISTS idx_events_worktree_seq ON events(worktree, seq, session_id, kind);
`;

// Version 12 (D-1572-CHUNK-SPAN-1, #1572): the rowid span of each source's chunks, so a read of one source takes its rows
// by rowid (chunks.source_id is UNINDEXED: `WHERE source_id = ?` read every chunk of the store). Existing chunks get their
// span from one pass over chunks, so the step grows with the table and runs after the reply in a call; every chunk stays.
export const DDL_V12: string = `
ALTER TABLE sources ADD COLUMN chunk_lo INTEGER;
ALTER TABLE sources ADD COLUMN chunk_hi INTEGER;
UPDATE sources SET chunk_lo = g.lo, chunk_hi = g.hi
  FROM (SELECT source_id, MIN(rowid) AS lo, MAX(rowid) AS hi FROM chunks GROUP BY source_id) AS g
  WHERE g.source_id = sources.id;
`;

// Ascending by version; step N brings the DB from N-1 to N. `indexesRows`: the step builds an index over the rows already
// in events, so its cost grows with the table (D-1457-HOOK-DEFER-3: 28-32 s on a 113k-row store). An open inside a hook or
// a ctx_* tool call (in OpenCode and Pi that is the host's own thread, D-1457-INPROC-DEFER-4) stops before such a step;
// D-1457-AFTER-REPLY-1 runs it after the reply on a worker thread (store/deferred.ts); a plain open runs it in place.
// #1597 D-1597-REBUILD-DEFER-1: `rebuildsRows`: the step copies every chunk (3 rebuilds chunks, 4 fills the trigram
// table), so it grows with the table too; an in-call or hook open stops before it as well. No read works below it.
const MIGRATIONS: ReadonlyArray<{ version: number; sql: string; indexesRows?: true; rebuildsRows?: true }> = [
  { version: 1, sql: DDL },
  { version: 2, sql: DDL_V2 },
  { version: 3, sql: DDL_V3, rebuildsRows: true },
  { version: 4, sql: DDL_V4, rebuildsRows: true },
  { version: 5, sql: DDL_V5 },
  { version: 6, sql: DDL_V6 },
  { version: 7, sql: DDL_V7 },
  { version: 8, sql: DDL_V8 },
  { version: 9, sql: DDL_V9 },
  { version: 10, sql: DDL_V10, indexesRows: true },
  { version: 11, sql: DDL_V11, indexesRows: true },
  { version: 12, sql: DDL_V12, indexesRows: true },
];

/** D-1457-AFTER-REPLY-1: the steps after `version`, for the build that runs after the reply (store/deferred.ts). */
export function stepsAfter(version: number): Array<{ version: number; sql: string }> {
  return MIGRATIONS.filter((step) => step.version > version).map((step) => ({ version: step.version, sql: step.sql }));
}

/** The version this open brings the DB to: SCHEMA_VERSION, or inside a call the version before the first pending step
 *  that indexes the existing rows. Every read works on that version: an index only makes a read faster. */
function targetVersion(fromVersion: number, inCall: boolean): number {
  if (!inCall) return SCHEMA_VERSION;
  let to = fromVersion;
  for (const step of MIGRATIONS) {
    if (step.version <= fromVersion) continue;
    if (step.indexesRows === true || step.rebuildsRows === true) break;
    to = step.version;
  }
  return to;
}

/** D-1457-INPROC-DEFER-4: a read works on `version` when it is SCHEMA_VERSION or every step above it only builds an index. */
export function readable(version: number): boolean {
  return version <= SCHEMA_VERSION && MIGRATIONS.every((step) => step.version <= version || step.indexesRows === true);
}

export function applyMigrations(db: DatabaseSync, fromVersion: number, opts?: { inCall?: boolean; privateFile?: true }): void {
  if (fromVersion === SCHEMA_VERSION) return;
  if (fromVersion > SCHEMA_VERSION) {
    throw new CtxError("SCHEMA_STALE", { found: fromVersion, want: SCHEMA_VERSION });
  }
  const inCall = opts?.inCall === true;
  if (targetVersion(fromVersion, inCall) === fromVersion) return; // D-1457-HOOK-DEFER-3: no transaction, no write lock
  // #1424 D-1424-UPKEEP-1: set before the first page is written, so a new store gives free pages back in place.
  if (opts?.privateFile === true) db.exec("PRAGMA auto_vacuum = INCREMENTAL");
  db.exec(PRAGMAS);
  db.exec("BEGIN IMMEDIATE");
  try {
    // #1587 D-1587-MIGRATE-REREAD-1: `fromVersion` was read before the write lock; another opener may have migrated the
    // store since. The version is read again under the lock, and only the steps above it run (none when it is current).
    // privateFile: the temp file of a new store (D-M2-CI-3), which no other opener sees and which runs no statement (#1501).
    const at = opts?.privateFile === true ? fromVersion : Number((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
    if (at > SCHEMA_VERSION) throw new CtxError("SCHEMA_STALE", { found: at, want: SCHEMA_VERSION });
    const to = targetVersion(at, inCall);
    for (const step of MIGRATIONS) {
      if (step.version > at && step.version <= to) db.exec(step.sql);
    }
    if (to !== at) db.exec(`PRAGMA user_version = ${to}`);
    db.exec("COMMIT");
  } catch (err) {
    // A failed BEGIN (busy past DB_TIMEOUT_MS) opens no transaction; a bare ROLLBACK would throw
    // "no transaction is active" and hide the real error (review-M1 #2).
    if (db.isTransaction) db.exec("ROLLBACK");
    throw err;
  }
}
