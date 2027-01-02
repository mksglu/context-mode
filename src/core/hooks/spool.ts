// D-1401-SPOOL-1 (#1401): hook writes under another process's write lock. A hook process waits at most
// HOOK_BUSY_MS for the project write lock (not DB_TIMEOUT_MS: the host kills a hook at HOOK_TIMEOUT_MS). When the
// lock stays busy, the write goes to <projectDir>/pending as one JSON file, and the next hook write in the project
// that gets the lock applies the pending files first, oldest first. No journal row and no indexed output is dropped.
// D-CI-PERF-7: node:fs through getBuiltinModule; a static ESM import of node:fs also loads fs/promises, readline and streams.
const { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync, unlinkSync, utimesSync, writeFileSync } = process.getBuiltinModule("node:fs") as typeof import("node:fs");
import { basename, join } from "node:path";
import {
  COMPACTED_META_PREFIX, DB_SHM_SUFFIX, DB_WAL_SUFFIX, HOOK_BUSY_MS, HOOK_EXIT_WAL_MAX_BYTES, HOOK_SPOOL_DIR, INDEX_WRITE_CHUNK, SPOOL_CLAIM_ABANDONED_MS, SPOOL_CLAIM_STALE_MS, SPOOL_DONE_META_PREFIX, SPOOL_DRAIN_MS, SPOOL_PIECE_BYTES, SQLITE_BUSY_CODE,
  SQLITE_PRIMARY_CODE_MASK,
} from "../contracts/constants.ts";
import type { Chunk, DbHandle, NewJournalRow, ProjectContext } from "../contracts/types.ts";
import { CtxError } from "../contracts/errors.ts";
import { closeDb, metaGet, metaSet, metaTake, openDb, withWrite } from "../store/db.ts";
import { appendEvent, tagSubagent } from "../journal/append.ts";
import { parseCompactBoundary } from "../journal/read.ts";
import { deleteChunkRows, insertChunks, insertUnits, reserveSource, type SourceDraft } from "../store/fts.ts";
import { chunkText } from "../index/chunk.ts";
import { layoutOf } from "../index/layout.ts";
import { buildUnits } from "../index/units.ts";
import { reportDetached } from "./fallback.ts";

/** One hook write. "row": a journal row and the time the hook took it. "src": a text to index as one source; id is
 * the reserved source row (null: not written yet), max the chunk size, units whether line units are written too. */
export type SpoolOp =
  | { t: "row"; row: NewJournalRow; at: number }
  | { t: "src"; id: number | null; src: SourceDraft; text: string; max: number; units: boolean }
  | { t: "seen"; key: string; add: Array<number | string> }
  | { t: "sub"; callId: string; agent: string; subagent: string }; // D-1440-CC-SUBAGENT-1

// D-1401-SEEN-SPOOL-1: a "seen" op (recall's sent-once list) carries this tag in its file name, so readSeen reads
// only those small files back, never an output text.
const SEEN_TAG = ".seen";

const OP_SUFFIX = ".json";
const CLAIM_SUFFIX = ".claim";
const TMP_SUFFIX = ".tmp";
const BAD_SUFFIX = ".bad";
const NAME_TIME_DIGITS = 15;
const NAME_SEQ_DIGITS = 6;
let nameSeq = 0;

// D-SPOOL-LIVE-CLAIM-1: a claimed file is named <queue name>.<claimer pid>.claim, so a claim is taken back only from a
// hook that is gone, and two claimers never share a path (a name with no pid is a claim made before this change).
function claimPath(base: string): string {
  return base + "." + String(process.pid) + CLAIM_SUFFIX;
}
// Signal 0 checks that the claimer exists; EPERM is a live process of another user (store/owners.ts isLive, kept here
// so the hook does not load its node:fs import, D-CI-PERF-7).
function isLive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as { code?: unknown }).code === "EPERM";
  }
}
function parseClaim(name: string): { base: string; pid: number | null } | null {
  if (!name.endsWith(CLAIM_SUFFIX)) return null;
  const rest = name.slice(0, -CLAIM_SUFFIX.length);
  if (rest.endsWith(OP_SUFFIX)) return { base: rest, pid: null };
  const dot = rest.lastIndexOf(".");
  const base = rest.slice(0, dot);
  const pid = Number(rest.slice(dot + 1));
  return dot > 0 && base.endsWith(OP_SUFFIX) && Number.isSafeInteger(pid) && pid > 0 ? { base, pid } : null;
}

export function isBusy(err: unknown): boolean {
  if (err instanceof CtxError && err.code === "STORE_MIGRATING") return true; // #1597: the rows wait, as behind a held lock
  const code = (err as { errcode?: unknown } | null)?.errcode;
  return typeof code === "number" && (code & SQLITE_PRIMARY_CODE_MASK) === SQLITE_BUSY_CODE;
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** #1516 D-1516-INPROC-HOOKDB-1: the hook handles of one in-process host instance (Pi, OMP, OpenCode), one per store. */
export interface HookDbs { open: Map<string, Promise<{ db: DbHandle; ino: number }>>; closed: boolean }

/** D-1536-HOOK-RUN-1 (#1536): one hook run. start: the performance.now() time from which the host's hook limit counts
 *  (the hook process: 0, its start; an in-process host: the call). pieces: the spool writes this run applied.
 *  after: the writes that wait for the run's answer (D-1545-AFTER-ANSWER-1). drainBy: when its drain time ends, for a run
 *  that stopped the VACUUM of an old store and waited for the lock (#1424 D-1424-UPKEEP-1, dispatch insist). */
export interface HookRun { start: number; pieces: number; after?: Array<() => void>; drainBy?: number }

interface HookCall { dbs: HookDbs; run: HookRun }
type Scope = { run<T>(store: HookCall, fn: () => T): T; getStore(): HookCall | undefined };
let scope: Scope | undefined; // made by the first in-process host; the hook process never loads node:async_hooks
let processRun: HookRun = { start: performance.now(), pieces: 0 };

/** An in-process host runs each hook call in its instance's scope, so the calls share one handle per store, and each
 *  call keeps its own run clock (D-1536-HOOK-RUN-1). */
export function withHookDbs<T>(dbs: HookDbs, fn: () => T): T {
  if (scope === undefined) {
    const { AsyncLocalStorage } = process.getBuiltinModule("node:async_hooks") as typeof import("node:async_hooks");
    scope = new AsyncLocalStorage<HookCall>();
  }
  return scope.run({ dbs, run: { start: performance.now(), pieces: 0 } }, fn);
}

/** D-1536-HOOK-RUN-1: handleHook starts the run's clock at `start` (a performance.now() time). The detached writes and
 *  the recall ranking of this run count their time from it. */
export function beginHookRun(start: number): void {
  const run = { start, pieces: 0 };
  const call = scope?.getStore();
  if (call === undefined) processRun = run;
  else call.run = run;
}

export function hookRun(): HookRun {
  return scope?.getStore()?.run ?? processRun;
}

/** D-1545-AFTER-ANSWER-1 (#1545): handleHook calls this once its answer is made. The run's waiting writes start in the
 *  next macrotask: the hook process writes its answer in the microtasks before it, and an in-process host gets its
 *  answer first too. The run's scope stays with them, so they keep the run's clock. */
export function answered(): void {
  const run = hookRun();
  const after = run.after;
  if (after === undefined) return;
  run.after = undefined;
  setImmediate(() => { for (const fn of after) fn(); });
}

// D-1536-HOOK-RUN-1: the run's drain time is over. A run always applies one piece, so a slow start still moves the queue.
function spent(run: HookRun): boolean {
  return run.pieces > 0 && performance.now() >= (run.drainBy ?? run.start + SPOOL_DRAIN_MS);
}

export function hookDbs(): HookDbs {
  return { open: new Map(), closed: false };
}

/** Session end of the host instance: close each handle it opened (PASSIVE checkpoint, closeDb). */
export async function closeHookDbs(dbs: HookDbs): Promise<void> {
  dbs.closed = true;
  const all = [...dbs.open.values()];
  dbs.open.clear();
  for (const p of all) await p.then(({ db }) => closeDb(db), () => undefined);
}

// D-1623-HOOK-NO-CKPT-1: the stores this hook process opened, for its exit (walLeftToServer).
const processStores = new Set<string>();

async function openHookDb(project: ProjectContext, inProcessHost: boolean): Promise<DbHandle> {
  const db = await openDb(project, { inHook: true }); // D-1457-AFTER-REPLY-1: never waits for this process's index build
  db.raw.exec("PRAGMA busy_timeout = " + String(HOOK_BUSY_MS));
  // D-1623-HOOK-NO-CKPT-1 (#1623): SQLite's autocheckpoint runs inside a COMMIT once the WAL holds 1000 pages, and copies
  // the whole backlog, so its time follows the WAL, not this hook's write (2.2 GB: 3.5-4.1 s under load, before the
  // answer). The host's limit counts until this process exits, so a hook process never checkpoints: the store's
  // long-lived connections do (ADR-0002 Q6: the server's journal thread and its ctx_* closes). An in-process host keeps
  // SQLite's rule (no hook limit; its kept handle is the one long-lived connection it has).
  if (!inProcessHost) {
    db.raw.exec("PRAGMA wal_autocheckpoint = 0");
    processStores.add(project.dbPath);
  }
  return db;
}

/**
 * D-1623-HOOK-NO-CKPT-1: true when the hook process should end without closing its store handles. Node closes them at a
 * natural exit, and the store's last connection then checkpoints the whole WAL. Over HOOK_EXIT_WAL_MAX_BYTES of frames that
 * close would copy, the WAL is left to the next open, which replays it; under it the close runs as before, so a store with
 * no server open keeps a small WAL. Every write of the run has committed by then. #1424 D-1424-UPKEEP-1: a -wal file keeps
 * its largest size after its frames are in context.db, so a large file is asked what it still holds; that close removes it.
 */
export function walLeftToServer(): boolean {
  for (const path of processStores) {
    try {
      if (statSync(path + DB_WAL_SUFFIX).size > HOOK_EXIT_WAL_MAX_BYTES && walBacklog(path) > HOOK_EXIT_WAL_MAX_BYTES) return true;
    } catch {
      // no -wal file: nothing to checkpoint
    }
  }
  return false;
}

// The bytes a checkpoint of the store would copy, from the WAL index this process has open (sqlite.org/walformat.html,
// "The WAL-Index File Format", native byte order): page size at 14, mxFrame at 16, nBackfill at 96. Unreadable = unknown.
const WAL_INDEX_BYTES = 100;
function walBacklog(path: string): number {
  let fd: number | undefined;
  try {
    fd = openSync(path + DB_SHM_SUFFIX, "r");
    const b = new DataView(new ArrayBuffer(WAL_INDEX_BYTES));
    if (readSync(fd, b, 0, WAL_INDEX_BYTES, 0) < WAL_INDEX_BYTES) return Number.POSITIVE_INFINITY;
    const size = b.getUint16(14, LITTLE_ENDIAN);
    return (b.getUint32(16, LITTLE_ENDIAN) - b.getUint32(96, LITTLE_ENDIAN)) * (size === 1 ? 65536 : size);
  } catch {
    return Number.POSITIVE_INFINITY;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
const LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

const inoOf = (path: string): number => { try { return statSync(path).ino; } catch { return -1; } };

/** The project store with the hook's short lock wait. D-1457-HOOK-DEFER-3: the open skips a migration step that indexes
 *  the existing rows; the store keeps its version and every read works on it. The hook process opens one per call and
 *  exits (A21). #1516 D-1516-INPROC-HOOKDB-1: an in-process host keeps one per store for its instance, and opens again
 *  when that file is gone or replaced (ctx_purge, a store set aside), so a row never lands in a removed file. */
export async function hookDb(project: ProjectContext): Promise<DbHandle> {
  const dbs = scope?.getStore()?.dbs;
  if (dbs === undefined || dbs.closed) return openHookDb(project, dbs !== undefined);
  const key = project.dbPath;
  const kept = dbs.open.get(key);
  if (kept !== undefined) {
    const got = await kept.catch(() => undefined);
    if (got !== undefined && got.db.raw.isOpen && got.ino === inoOf(key)) return got.db;
    if (dbs.open.get(key) === kept) dbs.open.delete(key);
    if (got !== undefined) closeDb(got.db);
  }
  const opening = openHookDb(project, true).then((db) => ({ db, ino: inoOf(key) }));
  dbs.open.set(key, opening);
  opening.catch(() => { if (dbs.open.get(key) === opening) dbs.open.delete(key); });
  return (await opening).db;
}

function spoolDir(project: ProjectContext): string {
  return join(project.projectDir, HOOK_SPOOL_DIR);
}

/** Write `op` to the spool: a private .tmp name first, then one rename, so a reader never sees half a file. */
export function spool(project: ProjectContext, op: SpoolOp): void {
  spoolFile(project, op, false);
}

// The queue name of the file; `claimed` puts it in place already claimed by this process (D-1545-AFTER-ANSWER-1).
function spoolFile(project: ProjectContext, op: SpoolOp, claimed: boolean): string {
  const dir = spoolDir(project);
  mkdirSync(dir, { recursive: true });
  const name = String(Date.now()).padStart(NAME_TIME_DIGITS, "0") + "-" + String(process.pid) + "-" + String(nameSeq++).padStart(NAME_SEQ_DIGITS, "0");
  const tmp = join(dir, name + TMP_SUFFIX);
  const base = join(dir, name + (op.t === "seen" ? SEEN_TAG : "") + OP_SUFFIX);
  writeFileSync(tmp, JSON.stringify(op));
  renameSync(tmp, claimed ? claimPath(base) : base);
  return base;
}

// Apply one op. cur.op follows the work: once the source row is reserved, cur.op carries its id, so a busy
// lock after that spools the rest under the same id (the handle the model got stays valid). A drain gives `piece`:
// a large output then lands in pieces, and cur.paused says the rest waits for a later run (D-1536-SPOOL-PIECES-1).
type Cur = { op: SpoolOp; paused?: true; lost?: true };
type Piece = { run: HookRun; key: string };
// D-1536-SPOOL-PIECE-TIME-1: the chunks and the line units of an output, each made on its first use and then kept.
// A run that goes on from a progress row makes only the part its pieces write: the chunks while chunks are left, the
// line units once the chunks are in.
type Parts = { chunks(): Chunk[]; units(): Units };
function partsOf(op: SpoolOp & { t: "src" }, chunks?: Chunk[]): Parts {
  let c = chunks;
  let u: Units | undefined;
  return {
    chunks: () => (c ??= chunkText(op.text, "text", op.max)),
    units: () => (u ??= op.units ? buildUnits(op.text) : []),
  };
}
function runOp(db: DbHandle, op: SpoolOp, chunks: Chunk[] | undefined, cur: Cur, piece?: Piece): number | null {
  if (op.t === "row") {
    if (piece === undefined) appendEvent(db, op.row, op.at);
    else withWrite(db, (h) => noteLate(h, op.row.session_id, op.at, appendEvent(h, op.row, op.at)));
    return null;
  }
  if (op.t === "sub") {
    tagSubagent(db, op.callId, op.agent, op.subagent);
    return null;
  }
  if (op.t === "seen") {
    // A union with what the meta row holds: two writers of one list both land, in any order.
    withWrite(db, (h) => {
      const have = parseList(metaGet(h, op.key));
      const add = op.add.filter((v) => !have.includes(v));
      if (add.length > 0) metaSet(h, op.key, JSON.stringify([...have, ...add]));
    });
    return null;
  }
  const parts = partsOf(op, chunks);
  // D-1545-AFTER-ANSWER-1: a file with a progress row goes on from it, whatever its size.
  if (piece !== undefined && metaGet(db, piece.key) !== null) return storeSpooled(db, op, parts, cur, piece);
  const c = parts.chunks();
  const units = parts.units();
  // D-WIN-EXIT-1: one output is one write transaction, so one WAL fsync, while it fits the PRD §4 bound of
  // INDEX_WRITE_CHUNK per transaction (insertUnits counts body.length the same way); a larger one keeps the batches.
  // withWrite joins the open transaction. A failed transaction rolls the reserved row back too, so cur.op drops its id.
  let bytes = 0;
  for (const x of c) bytes += x.bytes;
  for (const u of units) bytes += u.body.length;
  if (bytes > INDEX_WRITE_CHUNK) {
    return piece === undefined ? storeSrc(db, op, c, units, chunks === undefined, cur) : storeSpooled(db, op, parts, cur, piece);
  }
  try {
    return withWrite(db, () => storeSrc(db, op, c, units, chunks === undefined, cur));
  } catch (err) {
    cur.op = op;
    throw err;
  }
}

// #1580 D-1580-SPOOL-COMPACT-1: a row the hook took before the session's latest compaction and the drain applied after
// its boundary was never in the live context the boundary stands for; its seq joins the boundary's `late` list, in the
// same transaction as the row, so recall reads it. The next compaction writes a new boundary that covers it.
function noteLate(db: DbHandle, sessionId: string, at: number, seq: number): void {
  const key = COMPACTED_META_PREFIX + sessionId;
  const value = metaGet(db, key);
  if (value === null) return;
  const b = parseCompactBoundary(value);
  if (b.at === undefined || at > b.at || seq <= b.seq || b.late.includes(seq)) return;
  metaSet(db, key, JSON.stringify({ seq: b.seq, source: b.source, at: b.at, late: [...b.late, seq] }));
}

// D-1651-LAYOUT-1: the source row of an output with what its chunks leave out of the text.
function withLayout(op: SpoolOp & { t: "src" }, chunks: Chunk[]): SourceDraft {
  const layout = layoutOf(op.text, chunks);
  return layout === undefined ? op.src : { ...op.src, layout };
}

function storeSrc(db: DbHandle, op: SpoolOp & { t: "src" }, c: Chunk[], units: Units, spooled: boolean, cur: Cur): number | null {
  let id = op.id;
  if (id === null) {
    id = reserveSource(db, withLayout(op, c), c);
    cur.op = { ...op, id };
  } else if (spooled) {
    // A spooled finish: the source may hold part of its chunks from the busy try, and a purge may have removed it.
    const sid = id;
    const gone = withWrite(db, (h) => {
      if (h.raw.prepare("SELECT 1 AS x FROM sources WHERE id = ?").get(sid) === undefined) return true;
      deleteChunkRows(h.raw, { sourceId: sid });
      return false;
    });
    if (gone) return null;
  }
  try {
    insertChunks(db, id, op.src, c);
    if (op.units) insertUnits(db, id, op.src.sessionId, units);
  } catch (err) {
    // A busy lock keeps the reserved row: the spooled finish clears its partial chunks and writes them again.
    if (isBusy(err)) throw err;
    const sid = id;
    withWrite(db, (h) => { // D-R4-RESERVE-1: no 0-chunk orphan; this removes what landed
      deleteChunkRows(h.raw, { sourceId: sid });
      h.raw.prepare("DELETE FROM sources WHERE id = ?").run(sid);
    });
    throw err;
  }
  return id;
}

type Units = ReturnType<typeof buildUnits>;
/** D-1536-SPOOL-PIECES-1: a spooled output's source id, and its first c chunks and first u line units in the store. */
type Done = { id: number; c: number; u: number };

function readDone(value: string | null): Done | null {
  if (value === null) return null;
  try {
    const v = JSON.parse(value) as { id?: unknown; c?: unknown; u?: unknown } | null;
    return typeof v?.id === "number" && typeof v.c === "number" && typeof v.u === "number" ? { id: v.id, c: v.c, u: v.u } : null;
  } catch {
    return null;
  }
}

/**
 * D-1536-SPOOL-PIECES-1 (#1536): a drained output larger than INDEX_WRITE_CHUNK lands in pieces. Its progress row (meta
 * key SPOOL_DONE_META_PREFIX + spool file name) holds the source id and how much landed; the source reservation and
 * every piece write it in their own transaction, so a run the host kills at any point leaves a row the next run goes
 * on from: one source row, no piece written twice. Returns the source id, or null when a purge removed the source.
 */
function storeSpooled(db: DbHandle, op: SpoolOp & { t: "src" }, parts: Parts, cur: Cur, piece: Piece): number | null {
  const { key, run } = piece;
  // D-1536-SPOOL-PIECE-TIME-1: the source row keeps the output's chunk count (reserveSource), so a run past the chunks
  // knows it without making them.
  const at = withWrite(db, (h): (Done & { n: number }) | null => {
    const kept = readDone(metaGet(h, key));
    const id = kept?.id ?? op.id;
    if (id === null) {
      const c = parts.chunks();
      const fresh = { id: reserveSource(h, withLayout(op, c), c), c: 0, u: 0 };
      metaSet(h, key, JSON.stringify(fresh));
      return { ...fresh, n: c.length };
    }
    const row = h.raw.prepare("SELECT chunk_count AS n FROM sources WHERE id = ?").get(id) as { n: number } | undefined;
    if (row === undefined) {
      if (kept !== null) metaTake(h, key);
      return null;
    }
    if (kept !== null) return { ...kept, n: Number(row.n) };
    // Spooled after a busy try: the source may hold part of its chunks; they go, and the output lands from the start.
    deleteChunkRows(h.raw, { sourceId: id });
    const fresh = { id, c: 0, u: 0 };
    metaSet(h, key, JSON.stringify(fresh));
    return { ...fresh, n: Number(row.n) };
  });
  if (at === null) return null;
  // D-1536-SPOOL-PIECE-TIME-1: cur.op stays the op as read. The progress row, written with the reservation, holds the
  // source id for every later run, so a paused file goes back to the queue by a rename, not a rewrite of the output.
  try {
    const landed = storePieces(db, op, parts, at.n, { id: at.id, c: at.c, u: at.u }, key, run);
    if (landed === "paused") cur.paused = true;
    else if (landed === "lost") cur.lost = true;
  } catch (err) {
    if (isBusy(err)) throw err; // the progress row stays: the next run goes on from it
    withWrite(db, (h) => { // D-R4-RESERVE-1: no 0-chunk orphan; this removes what landed
      deleteChunkRows(h.raw, { sourceId: at.id });
      h.raw.prepare("DELETE FROM sources WHERE id = ?").run(at.id);
      metaTake(h, key);
    });
    throw err;
  }
  return at.id;
}

// The piece that starts at `from`, at least one item; the chunks first, then the line units. D-1545-AFTER-ANSWER-1:
// the last chunks and the first line units may share a piece, so an output up to INDEX_WRITE_CHUNK keeps its one data
// transaction (D-WIN-EXIT-1). D-1536-SPOOL-PIECE-TIME-1: a larger output lands in pieces of at most SPOOL_PIECE_BYTES,
// so the piece a run writes past its drain time stays small on a slow or loaded machine.
// D-1536-SPOOL-PIECE-TIME-1: the line units are made only when the piece reaches them.
function nextPiece(parts: Parts, chunkCount: number, from: Done): Done {
  const cap = from.c === 0 && from.u === 0 && fitsWhole(parts, chunkCount) ? INDEX_WRITE_CHUNK : SPOOL_PIECE_BYTES;
  const next = { ...from };
  let bytes = 0;
  const fits = (n: number): boolean => (next.c === from.c && next.u === from.u) || bytes + n <= cap;
  if (next.c < chunkCount) {
    const c = parts.chunks();
    while (next.c < chunkCount && fits((c[next.c] as Chunk).bytes)) bytes += (c[next.c++] as Chunk).bytes;
    if (next.c < chunkCount) return next;
  }
  const units = parts.units();
  while (next.u < units.length && fits((units[next.u] as Units[number]).body.length)) bytes += (units[next.u++] as Units[number]).body.length;
  return next;
}

// The output's chunks and line units hold at most INDEX_WRITE_CHUNK bytes, counted as runOp counts them; the line
// units are made only when the chunks fit.
function fitsWhole(parts: Parts, chunkCount: number): boolean {
  let bytes = 0;
  if (chunkCount > 0) {
    for (const x of parts.chunks()) if ((bytes += x.bytes) > INDEX_WRITE_CHUNK) return false;
  }
  for (const u of parts.units()) if ((bytes += u.body.length) > INDEX_WRITE_CHUNK) return false;
  return true;
}

// D-1536-SPOOL-PIECES-1: pieces (nextPiece), each one transaction with the progress row. The run always writes one
// piece; past its drain time the rest waits ("paused"); "done" when the whole output landed (its progress row is gone
// then). D-SPOOL-LIVE-CLAIM-1: each piece lands only on the progress row this run wrote last; when another run moved it
// (a takeover of a claim left past SPOOL_CLAIM_ABANDONED_MS), this run writes nothing more ("lost").
function storePieces(db: DbHandle, op: SpoolOp & { t: "src" }, parts: Parts, chunkCount: number, at: Done, key: string, run: HookRun): "done" | "paused" | "lost" {
  // The line unit count is known once the chunks are in; until then a unit is left whenever the op has line units.
  const unitsLeft = (d: Done): boolean => op.units && (d.c < chunkCount || d.u < parts.units().length);
  let done = at;
  while (done.c < chunkCount || unitsLeft(done)) {
    const from = done;
    const next = nextPiece(parts, chunkCount, from);
    const left = next.c < chunkCount || unitsLeft(next);
    const mine = withWrite(db, (h) => {
      const now = readDone(metaGet(h, key));
      if (now === null || now.id !== from.id || now.c !== from.c || now.u !== from.u) return false;
      if (next.c > from.c) insertChunks(h, from.id, op.src, parts.chunks().slice(from.c, next.c));
      if (next.u > from.u) insertUnits(h, from.id, op.src.sessionId, parts.units().slice(from.u, next.u));
      if (left) metaSet(h, key, JSON.stringify(next));
      else metaTake(h, key);
      return true;
    });
    if (!mine) return "lost";
    done = next;
    run.pieces++;
    if (left && spent(run)) return "paused";
  }
  if (done === at) withWrite(db, (h) => { metaTake(h, key); }); // nothing was left to write
  return "done";
}

function parseList(value: string | null): Array<number | string> {
  if (value === null) return [];
  try {
    const v = JSON.parse(value) as unknown;
    return Array.isArray(v) ? v.filter((x): x is number | string => typeof x === "number" || typeof x === "string") : [];
  } catch {
    return [];
  }
}

/**
 * D-1401-SEEN-SPOOL-1: the sent-once list of `key`, spooled entries first, then the meta row. A drain applies a file
 * before it unlinks it, so an entry is in one of the two at every point. Read-only: no lock wait.
 */
export function readSeen(project: ProjectContext, db: DbHandle, key: string): Array<number | string> {
  const out: Array<number | string> = [];
  const dir = spoolDir(project);
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    // no spool dir: nothing waits
  }
  for (const name of names) {
    const base = parseClaim(name)?.base ?? name;
    if (!base.endsWith(SEEN_TAG + OP_SUFFIX)) continue;
    let op: SpoolOp | null = null;
    for (const n of seenNames(dir, name, base)) {
      try {
        op = JSON.parse(readFileSync(join(dir, n), "utf8")) as SpoolOp;
        break;
      } catch {
        // renamed by a drainer between readdir and read: try the other names; gone: it is in the meta row
      }
    }
    if (op !== null && op.t === "seen" && op.key === key) out.push(...op.add);
  }
  for (const v of parseList(metaGet(db, key))) if (!out.includes(v)) out.push(v);
  return out;
}

// The names a seen file can have now: as listed, in the queue, then claimed by a hook (D-SPOOL-LIVE-CLAIM-1: the claim
// name holds the claimer's pid, so those are listed again only when the first two are gone).
function* seenNames(dir: string, name: string, base: string): Generator<string> {
  yield name;
  if (base !== name) yield base;
  let now: string[] = [];
  try {
    now = readdirSync(dir);
  } catch {
    return;
  }
  for (const n of now) if (n !== name && parseClaim(n)?.base === base) yield n;
}

// D-1401-SEEN-SPOOL-1: the time until which this process takes the lock as busy. One hook run waits at most once
// (HOOK_BUSY_MS) for another writer's lock; its later detached writes in that window go to the spool at once.
let busyUntil = 0;

/** Apply `op` now; on a busy lock, spool what is left. Returns the source id of a "src" op when it is known. */
export function writeOrSpool(project: ProjectContext, db: DbHandle, op: SpoolOp, chunks?: Chunk[]): number | null {
  const cur: Cur = { op };
  try {
    return runOp(db, op, chunks, cur);
  } catch (err) {
    if (!isBusy(err)) throw err;
    busyUntil = Date.now() + HOOK_BUSY_MS;
    spool(project, cur.op);
    return cur.op.t === "src" ? cur.op.id : null;
  }
}

/** Fire-and-forget hook write: drain the spool, then apply `op` (or spool it). Never throws, never rejects. */
export function writeDetached(project: ProjectContext, op: SpoolOp, what: string, chunks?: Chunk[]): void {
  void (async () => {
    try {
      const db = await hookDb(project);
      if (Date.now() < busyUntil) {
        spool(project, op);
      } else if (drain(project, db)) {
        busyUntil = Date.now() + HOOK_BUSY_MS;
        spool(project, op); // the lock is busy: the row waits behind the older ones
      } else {
        writeOrSpool(project, db, op, chunks);
      }
    } catch (err) {
      try {
        if (!isBusy(err)) throw err;
        busyUntil = Date.now() + HOOK_BUSY_MS;
        spool(project, op);
      } catch (e) {
        reportDetached(project.agent, what, e, "hooks: " + what + " write failed: " + message(e) + "\n"); // D-1477-INPROC-STDERR-1
      }
    }
  })();
}

/**
 * D-1545-AFTER-ANSWER-1 (#1545): a PostToolUse output over SYNC_INDEX_MAX_BYTES (F1). Its op goes to the spool first,
 * claimed by this process, then its source row and its progress row (D-1536-SPOOL-PIECES-1) land in one transaction, so
 * the handle is the source id. Its chunks and line units land after the run's answer, in pieces, inside the run's drain
 * time; the rest goes back to the queue and the next hooks land it. A kill at any point keeps the file: a later drain
 * goes on from the progress row (a stale claim goes back to the queue). Returns the source id, or null when the lock
 * stays busy: then the op waits in the queue and the handle is its label (D-1401-SPOOL-1).
 */
export function indexAfterAnswer(project: ProjectContext, db: DbHandle, op: SpoolOp & { t: "src" }, chunks: Chunk[]): number | null {
  const base = spoolFile(project, op, true);
  const claimed = claimPath(base);
  const key = SPOOL_DONE_META_PREFIX + basename(base);
  let id: number;
  try {
    id = withWrite(db, (h) => {
      const sid = reserveSource(h, withLayout(op, chunks), chunks);
      metaSet(h, key, JSON.stringify({ id: sid, c: 0, u: 0 }));
      return sid;
    });
  } catch (err) {
    renameSync(claimed, base); // the op waits in the queue for the next drain
    if (!isBusy(err)) throw err;
    busyUntil = Date.now() + HOOK_BUSY_MS;
    return null;
  }
  const run = hookRun();
  (run.after ??= []).push(() => landClaimed(project, { ...op, id }, chunks, claimed, key));
  return id;
}

// D-1545-AFTER-ANSWER-1: the pieces of this run's own claimed output, from its progress row. The file goes when the
// output landed whole (or a purge removed its source), and back to the queue when the rest waits for a later run.
function landClaimed(project: ProjectContext, op: SpoolOp & { t: "src" }, chunks: Chunk[], claimed: string, key: string): void {
  const base = claimed.slice(0, claimed.lastIndexOf(".", claimed.length - CLAIM_SUFFIX.length - 1));
  void (async () => {
    try {
      const db = await hookDb(project);
      const cur: Cur = { op };
      if (!existsSync(claimed)) return; // D-SPOOL-LIVE-CLAIM-1: another hook took the claim back; the file is its now
      if (Date.now() < busyUntil) {
        ifClaimed(() => renameSync(claimed, base));
        return;
      }
      try {
        storeSpooled(db, op, partsOf(op, chunks), cur, { run: hookRun(), key });
      } catch (err) {
        if (!isBusy(err)) {
          renameSync(claimed, base + BAD_SUFFIX); // kept on disk, as a drain keeps a file it cannot apply
          throw err;
        }
        busyUntil = Date.now() + HOOK_BUSY_MS;
        ifClaimed(() => renameSync(claimed, base));
        return;
      }
      if (cur.lost === true) return; // D-SPOOL-LIVE-CLAIM-1: the file is the other hook's
      if (cur.paused === true) ifClaimed(() => renameSync(claimed, base));
      else ifClaimed(() => unlinkSync(claimed));
    } catch (err) {
      reportDetached(project.agent, "index", err, "hooks: index write failed: " + message(err) + "\n"); // D-1477-INPROC-STDERR-1
    }
  })();
}

// Take one spool file for this process: one rename, so two drainers never apply the same file. A claim older than
// SPOOL_CLAIM_STALE_MS whose hook is gone (the host killed it) goes back to the queue first. D-SPOOL-LIVE-CLAIM-1: a
// live hook keeps its claim, however long it stalls, up to SPOOL_CLAIM_ABANDONED_MS (a reused pid, a frozen process).
function claim(dir: string, name: string): string | null {
  let base = name;
  const held = parseClaim(name);
  if (held !== null) {
    const path = join(dir, name);
    try {
      const age = Date.now() - statSync(path).mtimeMs;
      if (age < SPOOL_CLAIM_STALE_MS) return null;
      if (held.pid !== null && age < SPOOL_CLAIM_ABANDONED_MS && isLive(held.pid)) return null;
      base = held.base;
      renameSync(path, join(dir, base));
    } catch {
      return null;
    }
  } else if (!name.endsWith(OP_SUFFIX)) {
    return null;
  }
  const claimed = join(dir, claimPath(base));
  try {
    renameSync(join(dir, base), claimed);
    const now = new Date();
    utimesSync(claimed, now, now);
    return claimed;
  } catch {
    return null;
  }
}

// D-SPOOL-LIVE-CLAIM-1: the claim name is gone when another hook took it back (SPOOL_CLAIM_ABANDONED_MS) after this
// run's last piece; the file and the rest of the output are that hook's then.
function ifClaimed(fn: () => void): void {
  try {
    fn();
  } catch (err) {
    if ((err as { code?: unknown }).code !== "ENOENT") throw err;
  }
}

// A claimed file goes back to the queue under its own name, with the op as it is now (a reserved source id).
function requeue(claimed: string, base: string, op: SpoolOp, now: SpoolOp): void {
  if (now === op) {
    renameSync(claimed, base);
  } else {
    writeFileSync(base + TMP_SUFFIX, JSON.stringify(now));
    renameSync(base + TMP_SUFFIX, base);
    unlinkSync(claimed);
  }
}

/**
 * Apply the pending spool files, oldest first, until SPOOL_DRAIN_MS after the hook run's start (D-1536-HOOK-RUN-1).
 * Returns true when the lock is busy (the file goes back to the queue and the drain stops), false otherwise.
 */
export function drain(project: ProjectContext, db: DbHandle): boolean {
  const dir = spoolDir(project);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return false; // no spool dir: nothing waits
  }
  const run = hookRun();
  for (const name of names.sort()) {
    if (spent(run)) return false;
    const claimed = claim(dir, name);
    if (claimed === null) continue;
    const base = claimed.slice(0, claimed.lastIndexOf(".", claimed.length - CLAIM_SUFFIX.length - 1));
    let op: SpoolOp;
    try {
      op = JSON.parse(readFileSync(claimed, "utf8")) as SpoolOp;
    } catch (err) {
      reportDetached(project.agent, "spool", err, "hooks: pending write unreadable: " + message(err) + "\n");
      renameSync(claimed, base + BAD_SUFFIX); // kept on disk, never applied twice
      continue;
    }
    const cur: Cur = { op };
    try {
      runOp(db, op, undefined, cur, { run, key: SPOOL_DONE_META_PREFIX + basename(base) });
    } catch (err) {
      if (isBusy(err)) {
        ifClaimed(() => requeue(claimed, base, op, cur.op));
        return true;
      }
      reportDetached(project.agent, "spool", err, "hooks: pending write failed: " + message(err) + "\n");
      renameSync(claimed, base + BAD_SUFFIX);
      continue;
    }
    if (cur.lost === true) continue; // D-SPOOL-LIVE-CLAIM-1: another hook took the file back; it is that hook's now
    if (cur.paused === true) {
      ifClaimed(() => requeue(claimed, base, op, cur.op)); // D-1536-SPOOL-PIECES-1: the rest of this output waits for a later run
      return false;
    }
    ifClaimed(() => unlinkSync(claimed));
    run.pieces++;
  }
  return false;
}
