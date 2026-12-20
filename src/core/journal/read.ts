// impl/02 §11, impl/00 §4 signatures (DEVIATIONS D-M1-1: null for a missing seq, optional kind kept).
// Read-only: WAL readers never block on BEGIN IMMEDIATE writers, so no transaction here.
import type { DbHandle, EventKind, JournalRow, StateRow } from "../contracts/types.ts";
import { MAX_CANDIDATES } from "../contracts/constants.ts";

/**
 * Rows of one session in seq order, optionally of one kind. An empty or unknown session id
 * returns []; never a "latest session" fallback (ADR-0009 §2, DECISIONS-r9 F4, PR #398).
 */
export function readSessionEvents(db: DbHandle, sessionId: string, kind?: EventKind): JournalRow[] {
  if (sessionId === "") return [];
  if (kind === undefined) {
    return db.raw
      .prepare("SELECT * FROM events WHERE session_id = ? ORDER BY seq ASC")
      .all(sessionId) as unknown as JournalRow[];
  }
  return db.raw
    .prepare("SELECT * FROM events WHERE session_id = ? AND kind = ? ORDER BY seq ASC")
    .all(sessionId, kind) as unknown as JournalRow[];
}

/**
 * #1457 (D-1457-LEAN-READ-2, design by @Lcstyle): this session's rows for the state block (renderState), seq order.
 * One read of idx_events_session_seq_state (session_id, seq, kind, ok, path, turn) gives every row in seq order with
 * no table read and no sort. The table is read by primary key only for rows the block renders from text: key and body
 * of decision rows, body of the MAX_CANDIDATES + 1 newest prompts, key of index rows, tool and key of failing
 * cmd/toolerr rows. A failure is open unless a later row of its key succeeded: one indexed lookup per failing key
 * answers that, and the row it finds is returned with its key. Passing cmd/toolerr rows and cost rows add no line, so
 * they are left out, except the newest row (session, upto and turn of the block). key and tool are null and body is ""
 * on rows where the block does not use them. The block is the same as over readSessionEvents rows.
 */
export function readStateRows(db: DbHandle, sessionId: string): StateRow[] {
  if (sessionId === "") return [];
  const all = db.raw
    .prepare(
      "SELECT seq, session_id, kind, NULL AS tool, NULL AS key, path, ok, '' AS body, turn " +
      "FROM events WHERE session_id = ? ORDER BY seq ASC",
    )
    .all(sessionId) as unknown as StateRow[];
  const newest = all.at(-1);
  if (newest === undefined) return [];
  const keyRow = db.raw.prepare("SELECT tool, key FROM events WHERE seq = ?");
  const textRow = db.raw.prepare("SELECT key, body FROM events WHERE seq = ?");
  const laterOk = db.raw.prepare(
    "SELECT seq FROM events WHERE session_id = ? AND kind IN ('cmd', 'toolerr') AND key = ? AND seq > ? AND ok = 1 LIMIT 1",
  );
  const prompts = all.filter((r) => r.kind === "prompt");
  const firstText = prompts.length > MAX_CANDIDATES ? (prompts[prompts.length - 1 - MAX_CANDIDATES] as StateRow).seq : 0;

  const out: StateRow[] = [];
  const lastFail = new Map<string, number>(); // key -> seq of its newest failing row
  for (const r of all) {
    const failing = (r.kind === "cmd" || r.kind === "toolerr") && r.ok !== 1;
    const fetch = r.kind === "decision" || (r.kind === "prompt" && r.seq >= firstText) ? textRow
      : r.kind === "index" || failing ? keyRow : null;
    if (fetch === null && r.kind !== "prompt" && r.kind !== "edit") continue; // a passing cmd/toolerr row or a cost row
    if (fetch !== null) {
      const got = fetch.get(r.seq);
      if (got === undefined) continue; // cleanup removed the row after the first read
      Object.assign(r, got);
    }
    if (failing && r.key !== null) lastFail.set(r.key, r.seq);
    out.push(r);
  }
  // Every row of a key after its newest failure passed, so the first row the lookup finds is enough.
  for (const [key, seq] of lastFail) {
    const hit = laterOk.get(sessionId, key, seq) as { seq: number } | undefined;
    const r = hit === undefined ? undefined : rowAt(all, hit.seq);
    if (r === undefined) continue; // none, or written after the first read
    r.key = key;
    out.push(r);
  }
  out.sort((a, b) => a.seq - b.seq);
  if (out.at(-1) !== newest) out.push(newest); // the highest seq, so seq order holds
  return out;
}

/** The row with this seq in `rows` (seq ascending), or undefined. */
function rowAt(rows: readonly StateRow[], seq: number): StateRow | undefined {
  let lo = 0;
  let hi = rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((rows[mid] as StateRow).seq < seq) lo = mid + 1;
    else hi = mid;
  }
  return rows[lo]?.seq === seq ? rows[lo] : undefined;
}

/** Primary-key read behind ctx_resume(seq:N) (ADR-0009 §4). A missing row is null, never a throw. */
export function readEventBySeq(db: DbHandle, seq: number): JournalRow | null {
  const row = db.raw.prepare("SELECT * FROM events WHERE seq = ?").get(seq);
  return row === undefined ? null : (row as unknown as JournalRow);
}

/** D-M7-SV-5: body of the newest prompt row of one session, or "" when there is none. */
export function readLastPrompt(db: DbHandle, sessionId: string): string {
  if (sessionId === "") return "";
  const row = db.raw
    .prepare("SELECT body FROM events WHERE session_id = ? AND kind = 'prompt' ORDER BY seq DESC LIMIT 1")
    .get(sessionId) as { body: string } | undefined;
  return row === undefined ? "" : row.body;
}

/** r3-ledger: the session goal, read as the first prompt of the session ("" when none). */
export function readFirstPrompt(db: DbHandle, sessionId: string): string {
  if (sessionId === "") return "";
  const row = db.raw
    .prepare("SELECT body FROM events WHERE session_id = ? AND kind = 'prompt' ORDER BY seq ASC LIMIT 1")
    .get(sessionId) as { body: string } | undefined;
  return row === undefined ? "" : row.body;
}

/**
 * DECISIONS-r11 (B): recall candidates, newest first. This session's rows plus the same worktree's rows of
 * prior sessions (ADR-0009 §8 rule 2: always filter by the current worktree). Cost rows carry no text.
 */
export function readRecallRows(
  db: DbHandle, sessionId: string, worktree: string, limit: number, maxSeq: number = Number.MAX_SAFE_INTEGER,
  late: readonly number[] = [],
): JournalRow[] {
  if (sessionId === "") return [];
  // #1394: this session's rows after the latest compaction (seq > maxSeq) are still in the model's live context.
  // #1580 D-1580-SPOOL-COMPACT-1: except `late`, rows a hook took before the compaction and the spool applied after it.
  if (late.length > 0) {
    const rows = readRecallRows(db, sessionId, worktree, limit, maxSeq);
    const more = db.raw
      .prepare("SELECT * FROM events WHERE seq IN (SELECT value FROM json_each(?)) AND session_id = ? AND kind <> 'cost'")
      .all(JSON.stringify(late), sessionId) as unknown as JournalRow[];
    return [...more, ...rows].sort((a, b) => b.seq - a.seq).slice(0, limit);
  }
  if (db.raw.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'idx_events_worktree_seq'").get() === undefined) {
    // D-1457-HOOK-DEFER-3: a hook on a store that waits for the v11 index reads the same rows by one walk back by seq.
    return db.raw
      .prepare(
        "SELECT * FROM events WHERE kind <> 'cost' AND ((session_id = ? AND seq <= ?) OR (worktree = ? AND session_id <> ?)) " +
        "ORDER BY seq DESC LIMIT ?",
      )
      .all(sessionId, maxSeq, worktree, sessionId, limit) as unknown as JournalRow[];
  }
  // D-1505-RECALL-READ-1 (#1505, design by @Lcstyle): each half takes its newest seqs from an index alone
  // (idx_events_session_seq_state, idx_events_worktree_seq), so rows after the boundary and rows of other worktrees
  // are never read; the table is read by primary key only for the rows returned.
  return db.raw
    .prepare(
      "SELECT * FROM events WHERE seq IN (" +
      "SELECT seq FROM (SELECT seq FROM events WHERE session_id = ? AND seq <= ? AND kind <> 'cost' ORDER BY seq DESC LIMIT ?) " +
      "UNION ALL " +
      "SELECT seq FROM (SELECT seq FROM events WHERE worktree = ? AND session_id <> ? AND kind <> 'cost' ORDER BY seq DESC LIMIT ?)" +
      ") ORDER BY seq DESC LIMIT ?",
    )
    .all(sessionId, maxSeq, limit, worktree, sessionId, limit, limit) as unknown as JournalRow[];
}

/** #1394: the boundary of the latest compaction of a session (meta COMPACTED_META_PREFIX + session id):
 *  {"seq": newest journal seq, "source": newest sources id, "at": epoch ms, "late": seqs}. #1580: `at` is when it was
 *  taken and `late` the rows a hook took before it that the spool applied after it. A value from before #1394 ("1")
 *  carries no boundary: every row stays a candidate, as before. */
export interface CompactBoundary { seq: number; source: number; at?: number; late: number[] }

export function parseCompactBoundary(value: string): CompactBoundary {
  const all: CompactBoundary = { seq: Number.MAX_SAFE_INTEGER, source: Number.MAX_SAFE_INTEGER, late: [] };
  try {
    const v = JSON.parse(value) as unknown;
    if (typeof v !== "object" || v === null) return all;
    const { seq, source, at, late } = v as { seq?: unknown; source?: unknown; at?: unknown; late?: unknown };
    return {
      seq: typeof seq === "number" ? seq : all.seq,
      source: typeof source === "number" ? source : all.source,
      ...(typeof at === "number" ? { at } : {}),
      late: Array.isArray(late) ? late.filter((n): n is number => typeof n === "number") : [],
    };
  } catch {
    return all;
  }
}

/** #1394: the newest journal seq (0 for an empty journal); the recall boundary a compaction records. */
export function readMaxSeq(db: DbHandle): number {
  const row = db.raw.prepare("SELECT COALESCE(MAX(seq), 0) AS n FROM events").get() as { n: number };
  return Number(row.n);
}

/** D-FU-GCH-2: true when this worktree holds at least one journal row written by this agent. */
export function hasAgentRows(db: DbHandle, worktree: string, agent: string): boolean {
  return db.raw.prepare("SELECT 1 FROM events WHERE worktree = ? AND agent = ? LIMIT 1").get(worktree, agent) !== undefined;
}

/** D-FU-GCH-2: true when this session already holds a journal row (so this is not its first turn). */
export function hasSessionRows(db: DbHandle, sessionId: string): boolean {
  return db.raw.prepare("SELECT 1 FROM events WHERE session_id = ? LIMIT 1").get(sessionId) !== undefined;
}

/** #1396: newest journal seq of one session, or 0 when it has none. Keys the SessionStart(compact) marker per compaction. */
export function lastSessionSeq(db: DbHandle, sessionId: string): number {
  const row = db.raw.prepare("SELECT MAX(seq) AS m FROM events WHERE session_id = ?").get(sessionId) as { m: number | null } | undefined;
  return row?.m ?? 0;
}
