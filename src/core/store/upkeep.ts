// #1424 D-1424-UPKEEP-1: what keeps context.db small, with no setting. Most of a grown store is no one's data: the FTS
// indexes keep the entries of deleted rows, and freed pages stay in the file. The journal's tool text had no bound at all,
// and one long transaction did all the deletes. upkeep() is the whole job as a list of short slices:
//   1. rows: the sources of impl/02 §8.1 (age, size cap), then the long journal tool text the cap has no room for: closed
//      sessions only, oldest first, and the start of each text stays, so recall ranks and shows the same rows. Prompts,
//      decisions, shorter text, and every row with its key, path and counters stay whole. Age alone takes no journal text;
//   2. indexes: an FTS5 merge, a few pages at a time, once the text of deleted sources is a large part of them;
//   3. space: free pages go back to the disk, once they are a large part of the file;
//   4. WAL: it starts again from its first frame, since every open with no other connection reads all of it, and its file
//      gets short again.
// Each write slice is its own BEGIN IMMEDIATE, so a hook or another server takes the write lock between two slices, and a
// process that exits loses at most one slice. upkeep() runs no SQL: cleanupProject (store/cleanup.ts) drives it in place,
// upkeepJob on a worker thread after a ctx_* reply (store/deferred.ts). Never in a hook.
import { statfsSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Worker as WorkerType } from "node:worker_threads";
import {
  DB_REWRITE_SUFFIX, DB_TIMEOUT_MS, DEFERRED_STEP_DELAY_MS, DEFERRED_STEP_TRIES, MS_PER_DAY, RETENTION_IDLE_DAYS, RETENTION_SIZE_CAP_BYTES,
  SQLITE_BUSY_CODE, SQLITE_PRIMARY_CODE_MASK, UPKEEP_FEW_UNITS, UPKEEP_FREE_MIN_BYTES, UPKEEP_FREE_PAGES, UPKEEP_FREE_SHARE, UPKEEP_GONE_SHARE, UPKEEP_MERGE_FIRST, UPKEEP_MERGE_MS, UPKEEP_MERGE_PAGES, UPKEEP_QUIET_MS,
  UPKEEP_ROW_COST, UPKEEP_SOURCE_SLICE_BYTES, UPKEEP_TEXT_KEEP, UPKEEP_TEXT_MIN_BYTES, UPKEEP_TEXT_NOTE, UPKEEP_TEXT_SLICE_BYTES, UPKEEP_WAL_BYTES, UPKEEP_WAL_FRAMES, UPKEEP_WAL_TRIES, UPKEEP_WATCH_MS,
} from "../contracts/constants.ts";
import { stopRewrite } from "./deferred.ts";
import type { StoreTurn, Upkeep } from "./deferred.ts";
import { countGone, GONE_BYTES_KEY, GONE_COUNT_KEY, LAYOUT_SWEEP, setChunkDeletes, spanChunkDeletes } from "./fts.ts";

type Value = number | string | null;
export interface Step { sql: string; args?: Value[] }
/** write: one BEGIN IMMEDIATE. read: one BEGIN (it fills temp tables only). plain: no transaction. rewrite: one VACUUM of
 *  the whole file, which the driver runs or leaves; no rows come back. `bytes`: what the file holds without its free pages.
 *  `from`: not before this time. */
export interface Slice { mode: "write" | "read" | "plain" | "rewrite"; steps: Step[]; bytes?: number; from?: number }
/** The rows of each step of a slice, in order. */
export type SliceRows = Array<Array<Record<string, Value>>>;

/** What retention may take. A session is open (warm) when it is named here or has a source or journal row since `since`. */
export interface RetentionPolicy { now: number; since: number; sessions: string[] }

const WARM = "temp.upkeep_warm"; // the open sessions
const SIZE = "temp.upkeep_size"; // stored bytes per source (a line unit whose source is gone still counts in the total)
const COLD = "temp.upkeep_cold"; // the journal rows whose text may go
const TEXT = "temp.upkeep_text"; // those that go, by slice
const GONE = "temp.upkeep_gone"; // the sources that go, by slice
const SCAN_SLICE = -1; // the slice of those with rows outside a rowid span
const TAKE = "temp.upkeep_take"; // the sources of one slice
const TAKEN = "id IN (SELECT id FROM " + TAKE + ")";
const ROWS = "temp.upkeep_rows"; // the rowids of one slice
const TABLES: ReadonlyArray<readonly [string, string]> = [
  [WARM, "(session_id TEXT PRIMARY KEY)"],
  [SIZE, "(id INTEGER PRIMARY KEY, n INTEGER)"],
  [COLD, "(seq INTEGER PRIMARY KEY, n INTEGER)"],
  [TEXT, "(slice INTEGER, seq INTEGER, PRIMARY KEY (slice, seq)) WITHOUT ROWID"],
  [GONE, "(slice INTEGER, id INTEGER, accessed_ts INTEGER, PRIMARY KEY (slice, id)) WITHOUT ROWID"],
  [TAKE, "(id INTEGER PRIMARY KEY, chunk_lo INTEGER, chunk_hi INTEGER, unit_lo INTEGER, unit_hi INTEGER)"],
  [ROWS, "(rid INTEGER PRIMARY KEY)"],
];
const DROPS: Step[] = TABLES.map(([name]) => ({ sql: "DROP TABLE IF EXISTS " + name }));
const CREATES: Step[] = TABLES.map(([name, columns]) => ({ sql: "CREATE TEMP TABLE " + name.slice("temp.".length) + columns }));

// D-1559-RETENTION-SESSION-1: a session with a journal row since ?1 is open. A binary search over seq (the rowid) finds the
// first such row: accessed_at grows with seq (D-1586-WARM-APPLIED-1), and it sits behind the body in the row, so a filter on
// it alone would read every stored text. NOT INDEXED: the planner takes the rowid range.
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
const NOT_WARM = `session_id NOT IN (SELECT session_id FROM ${WARM})`;
// A session that wrote a journal row after the plan (?) was resumed meanwhile: it is open, so its rows stay.
const NOT_RESUMED = "session_id NOT IN (SELECT session_id FROM events NOT INDEXED WHERE seq > ?)";

// The text that may go: of a tool row (the state block reads the body of prompts and decisions only, readStateRows), and
// long. octet_length reads no text; only a text whose bytes may all be its start has its characters counted. Recall never
// shows a row over RECALL_BUDGET_BYTES and ranks it by its start (pickRecall), which stays; ctx_search ranks sources, not
// the journal. n: the bytes it gives back. Text that left before is short, or carries the note.
const UTF8_MAX = 4; // bytes of one character
const NOTE = "'" + UPKEEP_TEXT_NOTE + "'";
const COLD_TEXT = `INSERT INTO ${COLD} SELECT seq, octet_length(body) - ${UPKEEP_TEXT_KEEP} FROM events NOT INDEXED
WHERE kind IN ('cmd', 'toolerr', 'edit', 'index') AND octet_length(body) > ${UPKEEP_TEXT_MIN_BYTES} AND ${NOT_WARM}
  AND (octet_length(body) > ${UTF8_MAX * UPKEEP_TEXT_KEEP} OR length(body) > ${1.5 * UPKEEP_TEXT_KEEP})
  AND (octet_length(body) > ${(UTF8_MAX + 1) * UPKEEP_TEXT_KEEP} OR instr(body, ${NOTE}) = 0)`;
// SQLite's text functions end at a NUL (`find -print0`, UTF-16 output): such a text keeps as many bytes as its first
// characters can have. Only a text that still has its planned size: two servers may run this job at the same time.
const START = `substr(body, 1, ${UPKEEP_TEXT_KEEP})`;
const SHORTEN = `UPDATE events SET body = IIF(length(${START}) = ${UPKEEP_TEXT_KEEP}, ${START}, CAST(substr(CAST(body AS BLOB), 1, ${UTF8_MAX * UPKEEP_TEXT_KEEP}) AS TEXT))
  || char(10) || ${NOTE} || octet_length(body) || ' bytes]'
WHERE seq IN (SELECT seq FROM ${TEXT} WHERE slice = ?) AND ${NOT_RESUMED}
  AND octet_length(body) = (SELECT c.n + ${UPKEEP_TEXT_KEEP} FROM ${COLD} c WHERE c.seq = events.seq)`;
// D-R4-RETENTION-1: the source bytes and the line units' bytes.
const SIZES = `INSERT INTO ${SIZE} SELECT id, SUM(n) FROM (
  SELECT id, bytes_total AS n FROM sources UNION ALL SELECT source_id, octet_length(body) FROM line_units
) WHERE id IS NOT NULL GROUP BY id`;
// Journal bytes never push a source out: the sources have the whole cap, as before, and the journal the room they leave.
const SOURCES_OVER = `SELECT
  (SELECT COALESCE(SUM(n), 0) FROM ${SIZE})
  - (SELECT COALESCE(SUM(n), 0) FROM ${SIZE} WHERE id IN (SELECT id FROM sources WHERE accessed_ts < ? AND ${NOT_WARM}))
  - ${RETENTION_SIZE_CAP_BYTES} AS over, (SELECT COALESCE(MAX(seq), 0) FROM events) AS top`;
const TEXT_OVER = `SELECT
  (SELECT COALESCE(SUM(n), 0) FROM ${SIZE} WHERE id NOT IN (SELECT id FROM ${GONE}))
  + (SELECT COALESCE(SUM(octet_length(body)), 0) FROM events NOT INDEXED)
  - ${RETENTION_SIZE_CAP_BYTES} AS over`;
// The oldest rows while the bytes taken before them are under `over` (?), cut into slices by cost.
const PICK_TEXT = `INSERT INTO ${TEXT}
SELECT SUM(n + ${UPKEEP_ROW_COST}) OVER (ORDER BY seq) / ${UPKEEP_TEXT_SLICE_BYTES}, seq FROM (
  SELECT seq, n, COALESCE(SUM(n) OVER (ORDER BY seq ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before FROM ${COLD}
) WHERE before < ?`;
// The same for sources, with every aged one.
const PICK_SOURCES = `INSERT INTO ${GONE}
SELECT SUM(n + ${UPKEEP_ROW_COST}) OVER (ORDER BY accessed_ts, id) / ${UPKEEP_SOURCE_SLICE_BYTES}, id, accessed_ts FROM (
  SELECT s.id, s.accessed_ts, z.n, s.accessed_ts < ?1 AS aged,
    COALESCE(SUM(IIF(s.accessed_ts < ?1, 0, z.n)) OVER (ORDER BY s.accessed_ts, s.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0) AS before
  FROM sources s JOIN ${SIZE} z ON z.id = s.id WHERE s.${NOT_WARM}
) WHERE aged OR before < ?2`;
// Every writer keeps the rowid span of a source's chunks and units (schema 7 and 12). A source with rows and no span, or
// with a span too short for its chunks (stored while version 12 came), is read by one pass over each table, for all of them
// together (D-1524-RETENTION-SET-1).
const NO_SPAN = `UPDATE ${GONE} SET slice = ${SCAN_SLICE} WHERE id IN (SELECT s.id FROM ${GONE} g JOIN sources s ON s.id = g.id JOIN ${SIZE} z ON z.id = s.id
WHERE (s.chunk_count > 0 AND (s.chunk_lo IS NULL OR s.chunk_hi - s.chunk_lo + 1 < s.chunk_count)) OR (s.unit_lo IS NULL AND z.n > s.bytes_total))`;
const GONE_SLICES = `SELECT g.slice, SUM(z.n) AS n FROM ${GONE} g JOIN ${SIZE} z ON z.id = g.id GROUP BY g.slice ORDER BY g.slice`;
const TAKE_SLICE = `INSERT INTO ${TAKE} SELECT s.id, s.chunk_lo, s.chunk_hi, s.unit_lo, s.unit_hi FROM ${GONE} g JOIN sources s ON s.id = g.id
WHERE g.slice = ? AND s.accessed_ts = g.accessed_ts AND s.${NOT_RESUMED}`;

// The sources ever stored (AUTOINCREMENT never goes back) and the ones left: the difference since the last full merge is
// how many deleted sources the indexes still carry; `n` and `text`: how many of them the deletes counted, and their bytes.
const INDEX_STATE = `SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'sources'), 0) AS seq, COUNT(*) AS live, COALESCE(SUM(bytes_total), 0) AS bytes,
  (SELECT COUNT(*) FROM (SELECT 1 FROM line_units LIMIT ${UPKEEP_FEW_UNITS + 1})) AS units,
  (SELECT CAST(value AS INTEGER) FROM meta WHERE key = '${GONE_COUNT_KEY}') AS n, (SELECT CAST(value AS INTEGER) FROM meta WHERE key = '${GONE_BYTES_KEY}') AS text,
  (SELECT value FROM meta WHERE key = ?) AS merged, (SELECT value FROM meta WHERE key = ?) AS merging FROM sources`;
interface IndexState { seq: number; live: number; n: number; text: number }
const INDEXES = ["chunks_tri", "line_units", "chunks"];
// An index made again from the rows left, in one slice.
const fresh = (table: string): Step[] => (table === "chunks_tri"
  ? [{ sql: "INSERT INTO chunks_tri(chunks_tri) VALUES ('delete-all')" }, { sql: "INSERT INTO chunks_tri(rowid, body, title) SELECT rowid, body, title FROM chunks" }]
  : [{ sql: `INSERT INTO ${table}(${table}) VALUES ('rebuild')` }]);
const META_SET = "INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value";
const META_LESS = "UPDATE meta SET value = MAX(0, CAST(value AS INTEGER) - ?) WHERE key = ?"; // 0: two servers ended one merge
const MERGED_KEY = "upkeep-merged"; // IndexState of the last full merge
const MERGING_KEY = "upkeep-merging"; // IndexState and table of a merge that has begun and has not ended
const VACUUM_KEY = "upkeep-vacuum";
const WAL_KEY = "upkeep-wal";
// ms: the time of the merge alone. The flush of a commit takes as long for a few pages, and a driver pauses between slices.
const COUNTS: Step = { sql: `SELECT total_changes() AS n, julianday('now') * ${MS_PER_DAY} AS ms` };
const SPACE: Step[] = [
  { sql: "PRAGMA freelist_count" }, { sql: "PRAGMA page_count" }, { sql: "PRAGMA page_size" }, { sql: "PRAGMA auto_vacuum" },
  { sql: "SELECT value FROM meta WHERE key = ?", args: [VACUUM_KEY] },
];
const AUTO_VACUUM_INCREMENTAL = 2;
// In WAL mode the file gets shorter when the checkpoint writes it. PASSIVE: it waits for no one (D-NO-TRUNCATE-1), and no
// writer waits for it.
const CHECKPOINT: Step = { sql: "PRAGMA wal_checkpoint(PASSIVE)" };

const num = (rows: SliceRows, step: number, column: string): number => Number(rows[step]?.[0]?.[column] ?? 0);

/** Rows past the age or over the cap. Returns the sources deleted. */
function* rowSlices(p: RetentionPolicy): Generator<Slice, number, SliceRows> {
  const idle = p.now - RETENTION_IDLE_DAYS * MS_PER_DAY;
  const plan = yield { mode: "read", steps: [
    ...DROPS, ...CREATES,
    { sql: "INSERT OR IGNORE INTO " + WARM + " SELECT value FROM json_each(?)", args: [JSON.stringify(p.sessions)] },
    { sql: "INSERT OR IGNORE INTO " + WARM + " SELECT session_id FROM sources WHERE accessed_ts >= ?", args: [p.since] },
    { sql: WARM_EVENTS, args: [p.since] },
    { sql: SIZES }, { sql: COLD_TEXT },
    { sql: SOURCES_OVER, args: [idle] },
  ] };
  const top = num(plan, plan.length - 1, "top");
  const gone = yield { mode: "read", steps: [
    { sql: PICK_SOURCES, args: [idle, num(plan, plan.length - 1, "over")] }, { sql: TEXT_OVER },
    { sql: NO_SPAN }, { sql: GONE_SLICES }, { sql: "SELECT COALESCE(SUM(n), 0) AS n FROM " + SIZE },
  ] };
  const text = yield { mode: "read", steps: [{ sql: PICK_TEXT, args: [num(gone, 1, "over")] }, { sql: "SELECT DISTINCT slice FROM " + TEXT + " ORDER BY slice" }] };
  for (const { slice } of text[1] ?? []) {
    yield { mode: "write", steps: [{ sql: SHORTEN, args: [slice ?? 0, top] }] };
  }
  let deleted = 0;
  let left = num(gone, 4, "n");
  let dropped = 0;
  for (const { slice, n } of gone[3] ?? []) {
    const done = yield { mode: "write", steps: [
      { sql: "DELETE FROM " + TAKE }, { sql: TAKE_SLICE, args: [slice ?? 0, top] },
      ...[...(slice === SCAN_SLICE ? setChunkDeletes(TAKE) : spanChunkDeletes(TAKE, ROWS)), ...countGone(TAKEN)].map((sql) => ({ sql })),
      { sql: "DELETE FROM sources WHERE " + TAKEN }, { sql: "SELECT changes() AS n" },
    ] };
    deleted += num(done, done.length - 1, "n");
    // A merge slice ends after the pages it writes, and deleted entries write none: it runs while the text left is no less
    // than the text that went, or one slice reads the whole index (2 s for 100 MB of text).
    left -= Number(n ?? 0);
    dropped += Number(n ?? 0);
    if (dropped < left) continue;
    dropped = 0;
    yield* indexSlices(true);
  }
  yield { mode: "write", steps: [{ sql: LAYOUT_SWEEP }] };
  yield { mode: "read", steps: DROPS };
  return deleted;
}

/** An FTS5 delete only adds a "deleted" entry; the old entry and that one leave the index when a merge meets both. The
 *  first 'merge' (negative) puts every segment in one merge, as 'optimize' does; the next ones go on with it. Same rows,
 *  same ranks. A merge that stopped goes on in the next run, where MERGING_KEY says: the negative form would begin again, and
 *  sessions shorter than the merge would never end it. usermerge 2 (the lowest): with the default 4 a 'merge' does nothing
 *  while a merge of 2 or 3 segments is open and as many new ones wait, and it has no effect on an insert. */
function* indexSlices(due = false): Generator<Slice, void, SliceRows> {
  const at = yield { mode: "read", steps: [{ sql: INDEX_STATE, args: [MERGED_KEY, MERGING_KEY] }] };
  const now: IndexState = { seq: num(at, 0, "seq"), live: num(at, 0, "live"), n: num(at, 0, "n"), text: num(at, 0, "text") };
  const last = JSON.parse(String(at[0]?.[0]?.merged ?? '{"seq":0,"live":0}')) as IndexState;
  const begun = JSON.parse(String(at[0]?.[0]?.merging ?? "null")) as (IndexState & { table: string }) | null;
  const bytes = num(at, 0, "bytes");
  const gone = last.live + (now.seq - last.seq) - now.live;
  // A source that was deleted uncounted (by a version before this one) is taken for one of mean size.
  const text = now.text + (Math.max(0, gone - now.n) * bytes) / Math.max(1, now.live);
  if (begun === null && (gone <= 0 || (!due && text * UPKEEP_GONE_SHARE < bytes))) return;
  // The state of the run that began: what was deleted after it is not in its merge.
  const state: IndexState = begun === null ? now : { seq: begun.seq, live: begun.live, n: begun.n, text: begun.text };
  // Next to nothing to write: one merge slice would read the whole index.
  const few = bytes <= UPKEEP_SOURCE_SLICE_BYTES;
  const fewUnits = num(at, 0, "units") <= UPKEEP_FEW_UNITS;
  for (const table of INDEXES.slice(begun === null ? 0 : Math.max(0, INDEXES.indexOf(begun.table)))) {
    if (table === "line_units" ? fewUnits : few) {
      yield { mode: "write", steps: fresh(table) };
      continue;
    }
    let pages = UPKEEP_MERGE_FIRST;
    for (let first = table !== begun?.table; ; first = false) {
      const r = yield { mode: "write", steps: [
        ...(first ? [{ sql: `INSERT INTO ${table}(${table}, rank) VALUES ('usermerge', 2)` }, { sql: META_SET, args: [MERGING_KEY, JSON.stringify({ ...state, table })] }] : []),
        COUNTS, { sql: `INSERT INTO ${table}(${table}, rank) VALUES ('merge', ?)`, args: [first ? -pages : pages] }, COUNTS,
      ] };
      const merge = (column: string): number => num(r, r.length - 1, column) - num(r, r.length - 3, column);
      // Each page written is a change, and a merge with nothing to do is one too: fewer than asked for = nothing left.
      if (merge("n") < Math.max(2, pages)) break;
      pages = merge("ms") > UPKEEP_MERGE_MS ? Math.max(1, pages >> 1) : Math.min(UPKEEP_MERGE_PAGES, pages * 2);
    }
  }
  yield { mode: "write", steps: [
    { sql: META_SET, args: [MERGED_KEY, JSON.stringify(state)] }, { sql: "DELETE FROM meta WHERE key = ?", args: [MERGING_KEY] },
    { sql: META_LESS, args: [state.n, GONE_COUNT_KEY] }, { sql: META_LESS, args: [state.text, GONE_BYTES_KEY] },
  ] };
}

/** Free pages go back to the disk in place. A store made before auto_vacuum was on needs one VACUUM for that: a `rewrite`,
 *  not before a day after its last try, so a driver that had to stop it does not write the file again and again. */
function* spaceSlices(): Generator<Slice, void, SliceRows> {
  const at = yield { mode: "read", steps: SPACE };
  const [pages, size] = [num(at, 1, "page_count"), num(at, 2, "page_size")];
  let free = num(at, 0, "freelist_count");
  const large = free * size >= UPKEEP_FREE_MIN_BYTES && free * UPKEEP_FREE_SHARE >= pages;
  const old = num(at, 3, "auto_vacuum") !== AUTO_VACUUM_INCREMENTAL;
  while (large && !old && free > 0) {
    const r = yield { mode: "write", steps: [{ sql: `PRAGMA incremental_vacuum(${UPKEEP_FREE_PAGES})` }, { sql: "PRAGMA freelist_count" }] };
    const left = num(r, 1, "freelist_count");
    if (left >= free) break; // other writers free pages faster than this takes them: the next run goes on
    free = left;
  }
  yield* walSlices();
  if (!large || !old) return;
  yield { mode: "rewrite", steps: [], bytes: (pages - free) * size, from: num(at, 4, "value") + MS_PER_DAY };
  yield* walSlices(); // the VACUUM went through the WAL, also one that was stopped
}

/** A WAL whose frames are all in context.db still holds them until the next write starts it again, and a process that is
 *  the only one to open the store (a hook between two sessions) reads every frame first: 0.5 s for 1.6 GB. PASSIVE, and a
 *  small write: no reader waits, no frame is lost. The file keeps its largest size (1.5 GB after a VACUUM of that much) for as
 *  long as a server has the store; with a size limit on this connection, that write also gives the rest of it back. A reader
 *  that holds an old snapshot leaves it to the next run. */
function* walSlices(): Generator<Slice, void, SliceRows> {
  yield { mode: "plain", steps: [{ sql: `PRAGMA journal_size_limit = ${UPKEEP_WAL_BYTES}` }] };
  for (let tried = 0; tried < UPKEEP_WAL_TRIES; tried += 1) {
    const r = yield { mode: "plain", steps: [CHECKPOINT] };
    yield { mode: "write", steps: [{ sql: META_SET, args: [WAL_KEY, String(Date.now())] }] };
    if (num(r, 0, "log") < UPKEEP_WAL_FRAMES) return;
  }
}

/** The whole job. Returns the sources deleted. */
export function* upkeep(p: RetentionPolicy): Generator<Slice, number, SliceRows> {
  const deleted = yield* rowSlices(p);
  yield* indexSlices();
  yield* spaceSlices();
  return deleted;
}

// The worker: plain CommonJS for `eval: true`, as the schema build in store/deferred.ts. One connection for the whole job
// (the plan is in its temp tables). A store that is gone stays gone, and one that ctx_doctor set aside (D8) is a backup: a new
// file at the path ends the job, as it ends the journal writer's connection (D-1579-WRITER-INODE-1).
const SLICE_SOURCE = `
const { parentPort, workerData: w } = require("node:worker_threads");
const { statSync } = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const inoOf = () => { try { return statSync(w.path).ino; } catch { return -1; } };
const ino = inoOf();
const db = ino === -1 ? null : new DatabaseSync(w.path, { timeout: w.timeoutMs });
function begin() {
  for (let tried = 1; ; tried += 1) {
    try { return db.exec("BEGIN IMMEDIATE"); } catch (err) {
      if (tried >= w.tries || ((err && err.errcode) & w.mask) !== w.busy) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, w.waitMs);
    }
  }
}
parentPort.on("message", (slice) => {
  if (slice === null || db === null || inoOf() !== ino) {
    if (db !== null) db.close();
    if (slice !== null) parentPort.postMessage({ gone: true });
    return parentPort.close();
  }
  try {
    if (slice.mode === "write") begin();
    else if (slice.mode === "read") db.exec("BEGIN");
    const rows = slice.steps.map((s) => db.prepare(s.sql).all(...(s.args || [])));
    if (db.isTransaction) db.exec("COMMIT");
    parentPort.postMessage({ rows });
  } catch (err) {
    if (db.isTransaction) db.exec("ROLLBACK");
    parentPort.postMessage({ error: err instanceof Error ? err.message : String(err) });
  }
});
`;

type Answer = { rows?: SliceRows; gone?: true; error?: string };

// The one VACUUM of an old store holds the write lock for the whole file (13.7 s for 1.5 GB), so no one may wait for it. It
// runs when no other server has the store (`sole`), after UPKEEP_QUIET_MS with no ctx_* reply, with room on the disk, and in
// a child process: a ctx_* call that writes stops it at once (settled, store/deferred.ts), and SQLite drops the open
// transaction, as after any process that ends. So do a second server that starts, and a process with no owner file that
// opens the store to write: it removes the DB_REWRITE_SUFFIX file (stopRewrite, store/deferred.ts). A hook spools meanwhile
// (D-1401-SPOOL-1), and one whose write has no spool (a compaction) removes the file too. Left undone, the store only keeps
// its free pages and fills them again, and a later reply asks again.
const VACUUM_SOURCE = `
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(require("node:worker_threads").workerData, { timeout: ${DB_TIMEOUT_MS} });
db.exec("PRAGMA auto_vacuum = INCREMENTAL");
db.exec("VACUUM");
db.exec("PRAGMA wal_checkpoint(PASSIVE)");
db.close();
`;
// The child's main thread. VACUUM is one call that nothing interrupts, so it runs on a worker thread, and this thread looks
// for what ends it: the file is gone, or stdin closed, as it does when the server ends, however it ends (the server leaves
// by a signal, so none of its 'exit' handlers runs). SIGKILL: an exit would wait for that call.
const CHILD_SOURCE = `
const [source, path, file] = process.argv.slice(-3);
const stop = () => process.kill(process.pid, "SIGKILL");
process.stdin.on("error", stop).on("close", stop).resume();
setInterval(() => { if (!require("node:fs").existsSync(file)) stop(); }, ${UPKEEP_WATCH_MS});
new (require("node:worker_threads").Worker)(source, { eval: true, workerData: path }).once("exit", (code) => process.exit(code));
`;

// An owner file that cannot be read may be a live server's.
function alone(sole: () => boolean): boolean {
  try {
    return sole();
  } catch {
    return false;
  }
}

/** Returns undefined when the store got its VACUUM, else the time from which a later reply may ask again. */
async function rewrite(path: string, ask: (slice: Slice) => Promise<Answer>, slice: Slice, { hold, quiet }: StoreTurn, sole: () => boolean): Promise<number | undefined> {
  const from = slice.from ?? 0;
  if (Date.now() < from) return from;
  if (!alone(sole)) return 0; // before the wait: an in-process host never is
  await quiet(UPKEEP_QUIET_MS);
  const dir = dirname(path);
  const disk = statfsSync(dir);
  // The copy goes through a temp file and the WAL: room for both, and as much again left over.
  if (!alone(sole) || disk.bavail * disk.bsize < 3 * (slice.bytes ?? 0)) return 0;
  const marked = ask({ mode: "write", steps: [{ sql: META_SET, args: [VACUUM_KEY, String(Date.now())] }] });
  hold(marked);
  if ((await marked).rows === undefined) return 0;
  const { spawn } = process.getBuiltinModule("node:child_process") as typeof import("node:child_process");
  const file = path + DB_REWRITE_SUFFIX;
  writeFileSync(file, "");
  // SQLite's temp file goes where the room was looked for (TMP and TEMP: Windows), not to /tmp, which may be small or memory.
  const env = { ...process.env, SQLITE_TMPDIR: dir, TMP: dir, TEMP: dir };
  const child = spawn(process.execPath, ["-e", CHILD_SOURCE, VACUUM_SOURCE, path, file], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true, env });
  const stop = (): void => { child.kill("SIGKILL"); };
  const stdin = child.stdin as typeof child.stdin & { unref?(): void }; // nothing is written to it: open = this process lives
  stdin.on("error", () => {});
  stdin.unref?.(); // Bun's has none
  child.unref();
  const ended = new Promise<boolean>((resolve) => {
    child.once("exit", (code) => resolve(code === 0));
    child.once("error", () => resolve(false)); // no child, no VACUUM: the store stays as it is
  });
  hold(ended, stop);
  const watch = setInterval(() => { if (!alone(sole)) stop(); }, UPKEEP_WATCH_MS);
  watch.unref();
  const done = await ended;
  clearInterval(watch);
  stopRewrite(path);
  return done ? undefined : Date.now() + MS_PER_DAY;
}

/** upkeep() on a worker thread. After each write slice the lock is free for as long as the slice held it, so another
 *  writer never waits behind more than one slice. `hold` gets each slice that writes: this process's own writes wait for it.
 *  `sole` says whether no other server has the store. An old store that did not get its VACUUM (another server was there, a
 *  writer stopped it, it had its try today) is asked again after a later reply, for its space only. */
export function upkeepJob(path: string, policy: RetentionPolicy, sole: () => boolean): Upkeep {
  let from = 0; // when the VACUUM may be tried
  const again: Upkeep = async (turn) => (Date.now() < from || !alone(sole) ? again : await drive(spaceSlices(), turn));
  const drive = async (job: Generator<Slice, unknown, SliceRows>, turn: StoreTurn): Promise<Upkeep | void> => {
    const { Worker } = process.getBuiltinModule("node:worker_threads") as typeof import("node:worker_threads"); // D-CI-PERF-3
    const worker: WorkerType = new Worker(SLICE_SOURCE, {
      eval: true,
      workerData: { path, timeoutMs: DB_TIMEOUT_MS, tries: DEFERRED_STEP_TRIES, waitMs: DEFERRED_STEP_DELAY_MS, busy: SQLITE_BUSY_CODE, mask: SQLITE_PRIMARY_CODE_MASK },
    });
    let settle: { resolve: (a: Answer) => void; reject: (err: unknown) => void } | undefined;
    worker.on("message", (a: Answer) => settle?.resolve(a));
    worker.once("error", (err) => settle?.reject(err));
    worker.once("exit", (code) => settle?.reject(new Error("store upkeep ended with exit code " + code)));
    worker.unref(); // after the listeners, 'message' refs it. Never keeps the process alive; an exit rolls the open slice back
    const ask = (slice: Slice): Promise<Answer> => new Promise((resolve, reject) => {
      settle = { resolve, reject };
      worker.postMessage(slice);
    });
    let left: Upkeep | undefined;
    try {
      for (let next = job.next(); next.done !== true; ) {
        const slice = next.value;
        if (slice.mode === "rewrite") {
          const at = await rewrite(path, ask, slice, turn, sole);
          if (at !== undefined) {
            from = at;
            left = again;
          }
          next = job.next([]);
          continue;
        }
        const began = performance.now();
        const answer = ask(slice);
        if (slice.mode === "write") turn.hold(answer);
        const a = await answer;
        if (a.gone === true) return;
        if (a.rows === undefined) throw new Error(a.error);
        if (slice.mode === "write") await new Promise<void>((resolve) => { setTimeout(resolve, performance.now() - began).unref(); });
        next = job.next(a.rows);
      }
    } finally {
      settle = undefined;
      worker.postMessage(null);
    }
    return left;
  };
  return (turn) => drive(upkeep(policy), turn);
}
