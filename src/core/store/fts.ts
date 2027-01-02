// impl/02 §9, impl/00 §4 (ftsInsert/ftsQuery signatures), impl/05 §0 + ctx_search steps 5-8,
// DECISIONS-r9 M19 (order), M20 (RRF_K), M21 (SNIPPET_MAX_BYTES), V24 (tokenizer),
// ADR-0009 §8.3 (RRF for scope "project"), DEVIATIONS D-M1-8, D-M1-9, D-M1-T8-1..4.
// M4: ftsListSource (empty-query listing of one source, ADR-0009 §8.2); the timeline skips the
// reserved "decision" chunk sources, whose rows it already reads from the journal (D-M4-arch-5).
// M2: ftsInsert returns the new id (D-M2-1); ftsQueryTimeline (ADR-0009 §8.1, DECISIONS-r9 M14-M18,
// D-M2-3, D-M2-T3-1); rankTexts, the in-memory BM25 form selectChunksInMemory calls (impl/05 §5 step 2).
import { CtxError } from "../contracts/errors.ts";
import { CHUNK_SPAN_SCAN_SHARE, DECISION_SOURCE, ECHO_MAX_BYTES, INDEX_WRITE_CHUNK, LABEL_PREVIEW_BYTES, LAYOUT_META_PREFIX, MEMORY_LABEL_PREFIX, RECALL_QUERY_MAX_TERMS, RRF_K, SNIPPET_CODE_MAX_BYTES, SNIPPET_MAX_BYTES, SOURCE_HANDLE_MAX_DIGITS } from "../contracts/constants.ts";
import type { DatabaseSync, StatementSync } from "node:sqlite";
import type { Chunk, DbHandle, Hit, ProjectContext, SearchScope, SourceRow, TimelineRow, UnitCandidate } from "../contracts/types.ts";
import { metaGet, metaSet, withWrite } from "./db.ts";
import { noteBet } from "./lost-bet.ts";
import { FTS_TOKENIZE } from "./schema.ts";
import { buildSnippet, snippetTerms } from "./snippet.ts";
import { blankTokens, dotlessForms, isCjkLetter, STOPWORDS, wordTokens } from "./words.ts";

// The DB owns sources.id (AUTOINCREMENT, D-M1-4, D-M2-1).
const INSERT_SOURCE = `
INSERT INTO sources(session_id, worktree, agent, kind, label, bytes_total, chunk_count, created_ts, created_at, accessed_ts)
VALUES (:session_id, :worktree, :agent, :kind, :label, :bytes_total, :chunk_count, :created_ts, :created_at, :created_ts)
RETURNING id`;

const INSERT_CHUNK = `
INSERT INTO chunks(source_id, session_id, worktree, agent, ord, body, title) VALUES (?, ?, ?, ?, ?, ?, ?)`;

// One match set for every scope (PORTER_MATCH). Candidates = every MATCH row inside the scope and
// source filter; both RRF rank lists run over that full set before LIMIT/OFFSET (ADR-0009 §8.3).
// Order (M19 + #895, D-M2-R6-1): current session first, then the current worktree, then score desc,
// newest source first, ord asc. The worktree tier only changes the order for scope "project".
// Ranking reads only the narrow columns; the chunk body is fetched by rowid for the page rows alone,
// so a broad query never moves every matched body through the window sorts (review-M1 perf carry).
// D-SEARCH-3: BM25 weight of the title column against body 1.0. Measured 1/2/5/10 on the held-out set: 1.0
// keeps every whole fence of the 7 bench scenarios; 2-10 lose one (v1 weighted headings 5x).
const TITLE_WEIGHT = 1.0;

// D-SEARCH-4: the porter list, every match in final order (rid only; bodies load for one page).
// D-HQ-PERF-1: only scope "project" reads rank_a/rank_b (RRF). Scope session/worktree score by -bm, so
// their statement skips the two window sorts over every match (same rows, same order, about 35% less SQL time).
// D-HTML-READABLE-1: the raw body of an HTML page is stored as "<label> (raw)"; default search (no `source`) skips it.
export const RAW_LABEL_SUFFIX = " (raw)";
const NOT_RAW = `AND (:source IS NOT NULL OR substr(s.label, -${RAW_LABEL_SUFFIX.length}) <> '${RAW_LABEL_SUFFIX}')`;
const PORTER_MATCH = `
  SELECT chunks.rowid AS rid, chunks.source_id AS source_id, chunks.session_id AS session_id,
         chunks.worktree AS worktree, chunks.ord AS ord, s.created_ts AS created_ts,
         bm25(chunks, 0, 0, 0, 0, 0, 1.0, ${TITLE_WEIGHT}) AS bm,
         (chunks.rowid IN (SELECT rowid FROM chunks WHERE chunks MATCH :all)) AS full
  FROM chunks JOIN sources s ON s.id = chunks.source_id
  WHERE chunks MATCH :match
    AND (:scope <> 'session' OR chunks.session_id = :session_id)
    AND (:scope <> 'worktree' OR chunks.worktree = :worktree)
    AND (:source IS NULL OR s.label = :source)
    AND (:ids IS NULL OR s.id IN (SELECT value FROM json_each(:ids)))
    ${NOT_RAW}`;
const PORTER_ORDER = `
ORDER BY (session_id = :session_id) DESC, (worktree = :worktree) DESC, full DESC, score DESC, source_id DESC, ord ASC`;
const PORTER_RANK_PROJECT = `
WITH m AS (${PORTER_MATCH}
), r AS (
  SELECT *,
         ROW_NUMBER() OVER (ORDER BY full DESC, bm ASC, source_id DESC, ord ASC) AS rank_a,
         ROW_NUMBER() OVER (ORDER BY created_ts DESC, source_id DESC, ord ASC) AS rank_b
  FROM m
)
SELECT rid, source_id, session_id, worktree, ord, full, 1.0 / (:k + rank_a) + 1.0 / (:k + rank_b) AS score
FROM r${PORTER_ORDER}`;
const PORTER_RANK_BM25 = `
WITH m AS (${PORTER_MATCH}
)
SELECT rid, source_id, session_id, worktree, ord, full, -bm AS score
FROM m${PORTER_ORDER}`;

export function porterRankSql(scope: SearchScope): string {
  return scope === "project" ? PORTER_RANK_PROJECT : PORTER_RANK_BM25;
}

// D-SEARCH-4: the trigram list (substrings: identifiers, paths, partial words), same filters.
const TRI_RANK = `
SELECT t.rowid AS rid, c.source_id AS source_id, c.session_id AS session_id, c.worktree AS worktree, c.ord AS ord
FROM chunks_tri t JOIN chunks c ON c.rowid = t.rowid JOIN sources s ON s.id = c.source_id
WHERE chunks_tri MATCH :match
  AND (:scope <> 'session' OR c.session_id = :session_id)
  AND (:scope <> 'worktree' OR c.worktree = :worktree)
  AND (:source IS NULL OR s.label = :source)
  AND (:ids IS NULL OR s.id IN (SELECT value FROM json_each(:ids)))
  ${NOT_RAW}
ORDER BY bm25(chunks_tri, 1.0, ${TITLE_WEIGHT}) ASC, c.source_id DESC, c.ord ASC`;

const PAGE_ROWS = `
SELECT c.rowid AS rid, c.source_id AS source_id, c.ord AS ord, c.body AS body, s.label AS label
FROM chunks c JOIN sources s ON s.id = c.source_id
WHERE c.rowid IN (SELECT value FROM json_each(:ids))`;

const INSERT_TRI = "INSERT INTO chunks_tri(rowid, body, title) VALUES (?, ?, ?)";
// Contentless FTS5 delete: the row's own indexed text goes back in with the 'delete' command.
const TRI_DELETE = "INSERT INTO chunks_tri(chunks_tri, rowid, body, title) SELECT 'delete', rowid, body, title FROM chunks";

// The source fields a write stores. The id is the DB's own AUTOINCREMENT id; bytes_total and chunk_count come from the chunks.
// D-1651-LAYOUT-1: `layout` is what the chunks leave out of the text (index/layout.ts), kept in meta next to the row.
// D-1507-READ-BACK-1: `bet` is the file key of a full Read to the model; the row's write notes the bet under its handle.
export type SourceDraft = Pick<SourceRow, "sessionId" | "worktree" | "agent" | "kind" | "label" | "createdAt"> & { bet?: string; layout?: string };


// impl/02 §9.1, impl/05 step 4, D-M2-1: one sources INSERT + chunk INSERTs, each withWrite holding at
// most INDEX_WRITE_CHUNK bytes of chunk text (ADR-0002 decision 2). The source row rides the first
// batch; its new id is returned.
export function ftsInsert(db: DbHandle, src: Omit<SourceRow, "id"> & { layout?: string }, chunks: Chunk[]): number {
  const id = reserveSource(db, src, chunks);
  insertChunks(db, id, src, chunks);
  return id;
}

/**
 * D-CR3-HANDLE-2: write the source row alone (one small transaction) and return its id, so a caller can name
 * the source by its short id before the chunks are written (the detached F1 path). bytes_total and
 * chunk_count come from `chunks`, as ftsInsert stores them.
 */
export function reserveSource(db: DbHandle, src: SourceDraft, chunks: Chunk[]): number {
  let total = 0;
  for (const c of chunks) total += c.bytes;
  return withWrite(db, (h) => {
    const row = h.raw.prepare(INSERT_SOURCE).get({
      session_id: src.sessionId,
      worktree: src.worktree,
      agent: src.agent,
      kind: src.kind,
      label: src.label,
      bytes_total: total,
      chunk_count: chunks.length,
      created_ts: src.createdAt,
      created_at: new Date(src.createdAt).toISOString(),
    }) as { id: number };
    const id = Number(row.id);
    if (src.bet !== undefined) noteBet(h, src.sessionId, src.bet, sourceHandle(id)); // D-1507-READ-BACK-1: same transaction
    if (src.layout !== undefined) metaSet(h, LAYOUT_META_PREFIX + id, src.layout);
    return id;
  });
}

/** D-1651-LAYOUT-1: the record of a source's text that its chunks do not hold, or null. */
export function sourceLayout(db: DbHandle, id: number): string | null {
  return metaGet(db, LAYOUT_META_PREFIX + id);
}

/** D-1651-LAYOUT-1: the records whose source is gone. Retention and ctx_purge run it; ids are never used again. */
export const LAYOUT_SWEEP = "DELETE FROM meta WHERE key >= '" + LAYOUT_META_PREFIX + "' AND key < '" + LAYOUT_META_PREFIX.slice(0, -1) + ";' AND NOT EXISTS (SELECT 1 FROM sources WHERE id = CAST(substr(key, " + (LAYOUT_META_PREFIX.length + 1) + ") AS INTEGER))";

// D-R4-RESERVE-1: the detached write of a reserved source. When the chunk or unit write throws, the reserved
// row and whatever part of it landed are deleted, so no 0-chunk orphan stays in sources; the error is rethrown.
export function finishReserved(db: DbHandle, id: number, src: SourceDraft, chunks: Chunk[], units: ReadonlyArray<{ ord: number; body: string }>): void {
  try {
    insertChunks(db, id, src, chunks);
    insertUnits(db, id, src.sessionId, units);
  } catch (err) {
    withWrite(db, (h) => {
      deleteChunkRows(h.raw, { sourceId: id });
      h.raw.prepare("DELETE FROM sources WHERE id = ?").run(id);
    });
    throw err;
  }
}

/** The chunks of a reserved source, batched at INDEX_WRITE_CHUNK bytes per withWrite (porter + trigram). */
export function insertChunks(db: DbHandle, id: number, src: SourceDraft, chunks: Chunk[]): void {
  const batches: Chunk[][] = [];
  let batch: Chunk[] = [];
  let batchBytes = 0;
  for (const c of chunks) {
    if (batch.length > 0 && batchBytes + c.bytes > INDEX_WRITE_CHUNK) {
      batches.push(batch);
      batch = [];
      batchBytes = 0;
    }
    batch.push(c);
    batchBytes += c.bytes;
  }
  if (batch.length > 0) batches.push(batch);
  for (const rows of batches) {
    withWrite(db, (h) => {
      const ins = h.raw.prepare(INSERT_CHUNK);
      const tri = h.raw.prepare(INSERT_TRI);
      let lo = Number.MAX_SAFE_INTEGER;
      let hi = 0;
      for (const c of rows) {
        const title = c.title ?? "";
        const rid = ins.run(id, src.sessionId, src.worktree, src.agent, c.ord, c.text, title).lastInsertRowid;
        tri.run(rid, c.text, title);
        const r = Number(rid);
        if (r < lo) lo = r;
        if (r > hi) hi = r;
      }
      // D-1572-CHUNK-SPAN-1: the source row keeps the rowid span of its chunks (same transaction), for sourceChunkRows.
      if (rows.length > 0 && hasChunkSpan(h.raw)) h.raw.prepare(CHUNK_SPAN_SET).run(lo, lo, hi, hi, id);
    });
  }
}

// D-1572-CHUNK-SPAN-1 (#1572): source_id is UNINDEXED in the chunks FTS5 table, so `WHERE source_id = ?` reads every
// chunk row of the store (a 17 B source took 69 ms next to 345,000 other chunks). A rowid range does not help: with no
// MATCH, FTS5 still reads every row (12 ms for 90,000 rows, the same as no range); `rowid = ?` is one lookup. The sources
// row keeps the rowid span of its chunks, and a read looks up each rowid of the span, keeps the rows that carry the
// source id (batches of other sources may land inside the span) and uses them when they are as many as the source's
// chunk_count. Otherwise (chunks that landed without the span, a store below version 12, a span wider than
// 1/CHUNK_SPAN_SCAN_SHARE of the store) it reads by source id as before.
const CHUNK_SPAN_SET = "UPDATE sources SET chunk_lo = min(coalesce(chunk_lo, ?), ?), chunk_hi = max(coalesce(chunk_hi, ?), ?) WHERE id = ?";
const CHUNK_SPAN_OF = "SELECT chunk_lo AS lo, chunk_hi AS hi, chunk_count AS n, (SELECT coalesce(sum(chunk_count), 0) FROM sources) AS total FROM sources WHERE id = ?";
const CHUNKS_IN_SPAN = `
WITH RECURSIVE span(rid) AS (SELECT :lo UNION ALL SELECT rid + 1 FROM span WHERE rid < :hi)
SELECT c.ord, c.body FROM span CROSS JOIN chunks c ON c.rowid = span.rid
WHERE c.source_id = :id ORDER BY CAST(c.ord AS INTEGER)`;
const CHUNKS_OF = "SELECT ord, body FROM chunks WHERE source_id = ? ORDER BY CAST(ord AS INTEGER)";
const spanColumn = new WeakSet<DatabaseSync>();

/** The store has the chunk span columns (version 12). An in-call open can leave a store below it (D-1457-INPROC-DEFER-4);
 *  the after-reply build then adds them under the open handle, so only a yes is kept. */
function hasChunkSpan(raw: DatabaseSync): boolean {
  if (spanColumn.has(raw)) return true;
  const has = raw.prepare("SELECT 1 AS x FROM pragma_table_info('sources') WHERE name = 'chunk_lo'").get() !== undefined;
  if (has) spanColumn.add(raw);
  return has;
}

/** D-1572-CHUNK-SPAN-1: the chunks of one source in ord order. */
export function sourceChunkRows(raw: DatabaseSync, id: number): Array<{ ord: number; body: string }> {
  if (hasChunkSpan(raw)) {
    const span = raw.prepare(CHUNK_SPAN_OF).get(id) as { lo: number | null; hi: number | null; n: number; total: number } | undefined;
    if (span !== undefined && span.lo !== null && span.hi !== null && (Number(span.hi) - Number(span.lo) + 1) * CHUNK_SPAN_SCAN_SHARE <= Number(span.total)) {
      const rows = raw.prepare(CHUNKS_IN_SPAN).all({ lo: span.lo, hi: span.hi, id }) as unknown as Array<{ ord: number; body: string }>;
      if (rows.length === Number(span.n)) return rows;
    }
  }
  return raw.prepare(CHUNKS_OF).all(id) as unknown as Array<{ ord: number; body: string }>;
}

// #1595 D-1595-REINDEX-SUPERSEDE-1: a path or a URL names one document in its worktree. ctx_index of it again makes the
// new text the text: an unchanged text in the same session keeps its source (accessed now), a changed one is stored and
// the earlier sources of that document go once it has landed. Content labels may hold several texts and keep every one.
const DOCUMENT_SOURCES = "SELECT id, label, session_id AS session, bytes_total AS bytes, chunk_count AS n FROM sources WHERE worktree = ? AND kind = ? ORDER BY id DESC";
export interface DocumentSource { id: number; session: string; bytes: number; n: number; }

/** The sources of every document of one kind in one worktree, by label, newest first. One pass over sources. */
export function documentSources(raw: DatabaseSync, worktree: string, kind: "path" | "url"): Map<string, DocumentSource[]> {
  const out = new Map<string, DocumentSource[]>();
  for (const r of raw.prepare(DOCUMENT_SOURCES).all(worktree, kind) as unknown as Array<DocumentSource & { label: string }>) {
    const row = { id: Number(r.id), session: r.session, bytes: Number(r.bytes), n: Number(r.n) };
    const list = out.get(r.label);
    if (list === undefined) out.set(r.label, [row]);
    else list.push(row);
  }
  return out;
}

/** The source holds exactly this text: same chunk bytes, count, text and order, and the same layout record. */
export function sameText(db: DbHandle, src: DocumentSource, chunks: Chunk[], layout: string | undefined): boolean {
  return sameChunks(db.raw, src, chunks) && sourceLayout(db, src.id) === (layout ?? null);
}

function sameChunks(raw: DatabaseSync, src: DocumentSource, chunks: Chunk[]): boolean {
  let bytes = 0;
  for (const c of chunks) bytes += c.bytes;
  if (src.bytes !== bytes || src.n !== chunks.length) return false;
  const rows = sourceChunkRows(raw, src.id);
  return rows.length === chunks.length && rows.every((r, i) => r.body === chunks[i].text);
}

/** An unchanged document keeps its source; it counts as used now (retention reads accessed_ts). */
export function touchSource(db: DbHandle, id: number, now: number): void {
  withWrite(db, (h) => { h.raw.prepare("UPDATE sources SET accessed_ts = ? WHERE id = ?").run(now, id); });
}

const SPAN_ROWS = "WITH RECURSIVE span(rid) AS (SELECT :lo UNION ALL SELECT rid + 1 FROM span WHERE rid < :hi) SELECT rid FROM span";
const TRI_DELETE_SPAN = "INSERT INTO chunks_tri(chunks_tri, rowid, body, title) SELECT 'delete', c.rowid, c.body, c.title FROM (" + SPAN_ROWS + ") AS s CROSS JOIN chunks c ON c.rowid = s.rid WHERE c.source_id = :id";
const CHUNK_DELETE_SPAN = "DELETE FROM chunks WHERE rowid IN (" + SPAN_ROWS + ") AND source_id = :id";

/** #1424 D-1424-UPKEEP-1: the FTS indexes keep the text of deleted sources until a merge, which the upkeep begins by how much
 *  it is (store/upkeep.ts). These add the sources of `where`, in the transaction that deletes them and before it does. */
export const GONE_COUNT_KEY = "upkeep-gone";
export const GONE_BYTES_KEY = "upkeep-gone-bytes";
export function countGone(where: string): string[] {
  return [[GONE_COUNT_KEY, "COUNT(*)"], [GONE_BYTES_KEY, "COALESCE(SUM(bytes_total), 0)"]].map(([key, sum]) =>
    `INSERT INTO meta(key, value) SELECT '${key}', ${sum} FROM sources WHERE ${where} ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + excluded.value`);
}

/** Sources and their chunks leave the store in one transaction; a source with a chunk span is read by rowid. */
export function dropSources(db: DbHandle, ids: readonly number[]): void {
  if (ids.length === 0) return;
  withWrite(db, (h) => {
    for (const sql of countGone("id IN (SELECT value FROM json_each(?))")) h.raw.prepare(sql).run(JSON.stringify(ids));
    for (const id of ids) {
      let done = false;
      if (hasChunkSpan(h.raw)) {
        const span = h.raw.prepare(CHUNK_SPAN_OF).get(id) as { lo: number | null; hi: number | null; n: number; total: number } | undefined;
        const units = h.raw.prepare("SELECT unit_lo AS lo FROM sources WHERE id = ?").get(id) as { lo: number | null } | undefined;
        if (span !== undefined && span.lo !== null && span.hi !== null && units?.lo === null && (Number(span.hi) - Number(span.lo) + 1) * CHUNK_SPAN_SCAN_SHARE <= Number(span.total)) {
          const at = { lo: span.lo, hi: span.hi, id };
          h.raw.prepare(TRI_DELETE_SPAN).run(at);
          done = Number(h.raw.prepare(CHUNK_DELETE_SPAN).run(at).changes) === Number(span.n);
        }
      }
      if (!done) deleteChunkRows(h.raw, { sourceId: id });
      h.raw.prepare("DELETE FROM sources WHERE id = ?").run(id);
    }
  });
}

// The chunks a delete reaches: one source by id, every source with one label, every source one session indexed, or all of them.
export type ChunkScope = { sourceId: number } | { label: string } | { session: string } | "all";

// The one place chunk text leaves the store: porter rows, trigram rows and line units go together (D-SEARCH-4).
// Source rows stay with the caller. Returns the chunk rows deleted.
export function deleteChunkRows(raw: DatabaseSync, scope: ChunkScope): number {
  if (scope === "all") {
    raw.exec("INSERT INTO chunks_tri(chunks_tri) VALUES ('delete-all')");
    raw.exec("DELETE FROM line_units");
    raw.exec("UPDATE sources SET unit_lo = NULL, unit_hi = NULL WHERE unit_lo IS NOT NULL");
    if (hasChunkSpan(raw)) raw.exec("UPDATE sources SET chunk_lo = NULL, chunk_hi = NULL WHERE chunk_lo IS NOT NULL");
    return Number(raw.prepare("DELETE FROM chunks").run().changes);
  }
  // D-1527-PURGE-SESSION-1: the session form finds its sources by idx_sources_session.
  const [where, arg, own] = "sourceId" in scope
    ? ["source_id = ?", scope.sourceId, "id = ?"]
    : "label" in scope
      ? ["source_id IN (SELECT id FROM sources WHERE label = ?)", scope.label, "label = ?"]
      : ["source_id IN (SELECT id FROM sources WHERE session_id = ?)", scope.session, "session_id = ?"];
  raw.prepare(TRI_DELETE + " WHERE " + where).run(arg);
  raw.prepare("DELETE FROM line_units WHERE " + where).run(arg);
  raw.prepare("UPDATE sources SET unit_lo = NULL, unit_hi = NULL WHERE " + own).run(arg); // D-1401-UNITS-SPAN-1
  if (hasChunkSpan(raw)) raw.prepare("UPDATE sources SET chunk_lo = NULL, chunk_hi = NULL WHERE " + own).run(arg); // D-1572-CHUNK-SPAN-1
  return Number(raw.prepare("DELETE FROM chunks WHERE " + where).run(arg).changes);
}

// D-1524-RETENTION-SET-1 (#1524): the same three deletes for every source whose id is in the temp table `gone`, one
// pass per table. The { sourceId } form scans each table once per source (source_id is UNINDEXED), so a store with many
// expired sources paid that scan many times. Retention runs these on its own connection (store/cleanup.ts, deferred.ts).
export function setChunkDeletes(gone: string): string[] {
  const where = " WHERE source_id IN (SELECT id FROM " + gone + ")";
  return [TRI_DELETE + where, "DELETE FROM line_units" + where, "DELETE FROM chunks" + where];
}

// #1424 D-1424-UPKEEP-1: the same deletes for the few sources in the temp table `take` (id, chunk_lo, chunk_hi, unit_lo,
// unit_hi), read by their rowid spans, so the cost is theirs and not the store's. `rows` is a temp table for the rowids.
// IS NOT NULL: most sources have no line units, and to FTS5 a NULL bound is no bound (it reads the whole table).
export function spanChunkDeletes(take: string, rows: string): string[] {
  const fill = (table: string, span: string): string[] => ["DELETE FROM " + rows, `INSERT INTO ${rows} SELECT c.rowid FROM ${take} t CROSS JOIN ${table} c ON c.rowid BETWEEN t.${span}_lo AND t.${span}_hi WHERE t.${span}_lo IS NOT NULL AND c.source_id = t.id`];
  return [
    ...fill("chunks", "chunk"),
    `INSERT INTO chunks_tri(chunks_tri, rowid, body, title) SELECT 'delete', c.rowid, c.body, c.title FROM ${rows} r CROSS JOIN chunks c ON c.rowid = r.rid`,
    "DELETE FROM chunks WHERE rowid IN (SELECT rid FROM " + rows + ")",
    ...fill("line_units", "unit"),
    "DELETE FROM line_units WHERE rowid IN (SELECT rid FROM " + rows + ")",
  ];
}

// One source's chunks leave both tables (porter and trigram). Returns the chunk rows deleted.
export function deleteSourceChunks(raw: DatabaseSync, sourceId: number): number {
  return deleteChunkRows(raw, { sourceId });
}

// D-M1-T8-1: each whitespace-separated word becomes one FTS5 string ("" doubles a quote) with a
// prefix star, words joined by implicit AND. FTS5 operators in user text stay plain words.
function quotedTerms(q: string): string[] {
  const words: string[] = [];
  let cur = "";
  for (const ch of q) {
    // D-SEARCH-6: NUL ends an FTS5 string ("unterminated string"), so it splits words like whitespace.
    if (ch.trim() === "" || ch === "\u0000") {
      if (cur !== "") words.push(cur);
      cur = "";
    } else {
      cur += ch === '"' ? '""' : ch;
    }
  }
  if (cur !== "") words.push(cur);
  return words.map((w) => `"${w}"*`);
}

// #1677 D-1677-DOTLESS-I-1: a quoted prefix term and its other ı/I spellings (words.ts dotlessForms).
function termForms(term: string): string[] {
  return dotlessForms(term.slice(1, -2)).map((w) => `"${w}"*`);
}

// Any word: every spelling joined by OR.
function matchAny(terms: readonly string[]): string {
  return terms.flatMap(termForms).join(" OR ");
}

// Every word, each in any of its spellings. FTS5 has no implicit AND between groups in parentheses, and only the implicit
// AND skips a term with no token in it ("-"), so the explicit form leaves such a term out.
function matchAll(terms: readonly string[]): string {
  const groups = terms.map(termForms);
  if (groups.every((g) => g.length === 1)) return terms.join(" ");
  return groups.filter((g) => wordTokens(g[0]).length > 0).map((g) => "(" + g.join(" OR ") + ")").join(" AND ");
}

// The distinct quoted prefix terms of a text.
function distinctTerms(q: string): string[] {
  return [...new Set(quotedTerms(q))];
}

// D-SEARCH-2: STOPWORDS (words.ts) carry no search signal. A query made only of stopwords keeps all its words.

// D-SEARCH-2: the quoted prefix terms of a search query, stopwords dropped (all kept if all are stopwords).
function searchTerms(q: string): string[] {
  const all = distinctTerms(q);
  const kept = all.filter((t) => !STOPWORDS.has(t.slice(1, -2).toLowerCase()));
  return kept.length > 0 ? kept : all;
}


interface QueryRow { source_id: number; label: string; ord: number; body: string; score: number; }
interface RankRow { rid: number; source_id: number; session_id: string; worktree: string; ord: number; full?: number; }
interface PageRow { rid: number; source_id: number; ord: number; body: string; label: string; }

// D-SEARCH-4: the trigram match: every query word (stopwords out) of 3+ characters as one quoted
// substring, plus the whole query when it has more than one word; joined by OR.
function trigramMatch(q: string): string {
  const words = blankTokens(q);
  const kept = words.filter((w) => !STOPWORDS.has(w.toLowerCase()));
  const parts = new Set((kept.length > 0 ? kept : words).filter((w) => [...w].length >= 3));
  const whole = words.join(" ");
  if (words.length > 1 && [...whole].length >= 3) parts.add(whole);
  return [...parts].flatMap(dotlessForms).map((w) => `"${w.replaceAll('"', '""')}"`).join(" OR ");
}

// Levenshtein distance with a cut-off: returns max + 1 when the distance is over max.
// a and b are strings or code-point arrays (typoTerms passes an array only for a word with a letter outside the BMP).
function editDistance(a: string | readonly string[], b: string | readonly string[], max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      if (v < low) low = v;
    }
    if (low > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

// Prepared statements of the search path, cached per connection: one prepare per SQL text per db,
// not one per call. The WeakMap drops the cache when the connection object goes.
const STMTS = new WeakMap<DatabaseSync, Map<string, StatementSync>>();
function stmt(raw: DatabaseSync, sql: string): StatementSync {
  let m = STMTS.get(raw);
  if (m === undefined) {
    m = new Map();
    STMTS.set(raw, m);
  }
  let st = m.get(sql);
  if (st === undefined) {
    st = raw.prepare(sql);
    m.set(sql, st);
  }
  return st;
}

// The store tokenizer's terms for q (porter stems), in a private in-memory table.
function queryStems(q: string): string[] {
  const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite") | undefined;
  if (sqlite === undefined) throw new CtxError("NO_SQLITE");
  const mem = new sqlite.DatabaseSync(":memory:");
  try {
    mem.exec(`CREATE VIRTUAL TABLE q USING fts5(body, ${FTS_TOKENIZE}); CREATE VIRTUAL TABLE v USING fts5vocab(q, 'row');`);
    mem.prepare("INSERT INTO q(body) VALUES (?)").run(q);
    return (mem.prepare("SELECT term FROM v").all() as unknown as Array<{ term: string }>).map((r) => r.term);
  } finally {
    mem.close();
  }
}

// D-SEARCH-4: typo correction from the index vocabulary. Each query stem of 5+ characters that is not in
// the index takes the nearest index term (edit distance <= 2; ties: more documents, then term order).
// Returns the corrected quoted terms, or null when no stem changed.
const TYPO_MIN_LEN = 5;
const TYPO_MAX_DIST = 2;
/** D-1683-TYPO-PARTS-1: TYPO_MAX_DIST + 1 disjoint parts of a stem's code points, in order, as even in length as they go. */
function stemParts(cps: string[]): string[] {
  const k = TYPO_MAX_DIST + 1;
  const out: string[] = [];
  let at = 0;
  for (let p = 0; p < k; p++) {
    const size = Math.floor(cps.length / k) + (p < cps.length % k ? 1 : 0);
    out.push(cps.slice(at, at + size).join(""));
    at += size;
  }
  return out;
}
function typoTerms(db: DbHandle, words: string[]): string[] | null {
  const has = stmt(db.raw, "SELECT 1 AS x FROM chunks_vocab WHERE term = ?");
  // D-HQ-PERF-2: chunks_vocab has no index on length(term), so each read walks the whole porter vocabulary.
  // One read covers every missing stem's length window; each stem then keeps the rows of its own window
  // (same candidates, same term order as one read per stem).
  const stems = queryStems(words.join(" "));
  // Lengths in code points: the length(term) window below counts characters, not UTF-16 units.
  const lens = stems.map((stem) => [...stem].length);
  const miss = stems.map((stem, i) => has.get(stem) === undefined && lens[i] >= TYPO_MIN_LEN);
  if (!miss.includes(true)) return null;
  const missLens = lens.filter((_, i) => miss[i]);
  // #1683 D-1683-TYPO-PARTS-1: within TYPO_MAX_DIST edits, one of TYPO_MAX_DIST + 1 disjoint parts of the stem is still whole
  // in the term (an edit breaks at most one part; one between two parts breaks none). So the read keeps only the terms
  // that hold a part of a missing stem: the same candidates within reach, in the same term order, and SQLite drops the
  // rest before a row reaches JS (24,001 rows came to JS for a stem no term was near).
  const parts = stems.flatMap((stem, i) => (miss[i] ? stemParts([...stem]) : []));
  const near = stmt(db.raw, "SELECT term, doc, length(term) AS n FROM chunks_vocab WHERE length(term) BETWEEN ? AND ? AND ("
    + parts.map(() => "instr(term, ?) > 0").join(" OR ") + ")");
  const rows = near.all(Math.min(...missLens) - TYPO_MAX_DIST, Math.max(...missLens) + TYPO_MAX_DIST, ...parts) as unknown as Array<{ term: string; doc: number; n: number }>;
  let changed = false;
  const out: string[] = [];
  stems.forEach((stem, i) => {
    if (!miss[i]) {
      out.push(stem);
      return;
    }
    let best: { term: string; d: number; doc: number } | null = null;
    // A letter outside the BMP is two UTF-16 units but one character to length(term): compare code points then.
    const a = stem.length === lens[i] ? stem : [...stem];
    for (const r of rows) {
      const n = Number(r.n);
      if (n < lens[i] - TYPO_MAX_DIST || n > lens[i] + TYPO_MAX_DIST) continue;
      const d = editDistance(a, r.term.length === n ? r.term : [...r.term], TYPO_MAX_DIST);
      if (d > TYPO_MAX_DIST) continue;
      if (best === null || d < best.d || (d === best.d && (r.doc > best.doc || (r.doc === best.doc && r.term < best.term)))) {
        best = { term: r.term, d, doc: Number(r.doc) };
      }
    }
    if (best !== null) {
      out.push(best.term);
      changed = true;
    }
  });
  return changed ? out.map((t) => `"${t.replaceAll('"', '""')}"*`) : null;
}

// #1584 D-1584-CJK-SHORT-1: unicode61 keeps a run of Han, kana or Hangul letters as one token, the porter pass matches
// a term only as a token prefix, and the trigram pass needs 3+ letters: a 1-2 letter CJK word inside a run had no hit.
// After both passes found nothing, one read of the chunk texts in scope takes those that hold such a word, in the
// ranking's order (session, worktree, every word, newest source, ord) up to the page end. It runs only for a query
// with such a word and no porter hit (26 ms on 20k chunks; the vocabulary read typo correction does costs more).
const CJK_SCAN = `
SELECT c.rowid AS rid, c.source_id AS source_id, c.session_id AS session_id, c.worktree AS worktree, c.ord AS ord,
       (SELECT COUNT(*) FROM json_each(:words) w WHERE instr(c.body, w.value) > 0) = json_array_length(:words) AS full
FROM chunks c JOIN sources s ON s.id = c.source_id
WHERE EXISTS (SELECT 1 FROM json_each(:words) w WHERE instr(c.body, w.value) > 0)
  AND (:scope <> 'session' OR c.session_id = :session_id)
  AND (:scope <> 'worktree' OR c.worktree = :worktree)
  AND (:source IS NULL OR s.label = :source)
  AND (:ids IS NULL OR s.id IN (SELECT value FROM json_each(:ids)))
  ${NOT_RAW}
ORDER BY (c.session_id = :session_id) DESC, (c.worktree = :worktree) DESC, full DESC, c.source_id DESC, c.ord ASC
LIMIT :cap`;

/** The 1-2 letter search terms written only in CJK letters (the quoted terms of searchTerms, unquoted). */
function cjkShortWords(terms: string[]): string[] {
  const out: string[] = [];
  for (const t of terms) {
    const word = t.slice(1, -2).replaceAll('""', '"');
    const cps = [...word];
    if (cps.length <= 2 && cps.every((c) => isCjkLetter(c.codePointAt(0) as number))) out.push(word);
  }
  return out;
}

// D-BATCH-OWN-SOURCE-1: the next free serial n for labels "<prefix><n>" in this session (1 when none).
// MAX, not COUNT: a purged label in the middle never makes a later call reuse a label that still exists.
const LABEL_SERIAL = `
SELECT COALESCE(MAX(CAST(substr(label, length(:prefix) + 1) AS INTEGER)), 0) + 1 AS n
FROM sources WHERE session_id = :session_id AND substr(label, 1, length(:prefix)) = :prefix`;

export function nextLabelSerial(db: DbHandle, sessionId: string, prefix: string): number {
  const row = stmt(db.raw, LABEL_SERIAL).get({ session_id: sessionId, prefix }) as { n: number };
  return Number(row.n);
}

// impl/02 §9.2 + impl/05 steps 5, 7, 8 (D-M1-T8-2, D-M1-T8-4). Zero hits -> [], never throws for
// text input.
export function ftsQuery(
  db: DbHandle,
  q: string,
  scope: SearchScope,
  ctx: ProjectContext,
  sessionId: string,
  limit: number,
  offset: number,
  source?: string,
  sourceIds?: readonly number[],
): Hit[] {
  const terms = searchTerms(q);
  if (terms.length === 0) return [];
  // D-BATCH-OWN-SOURCE-1: `sourceIds` limits the search to these source rows (a call's own output).
  const ids = sourceIds === undefined ? null : JSON.stringify(sourceIds);
  const filter = { scope, session_id: sessionId, worktree: ctx.worktree, source: source ?? null, ids };
  // D-SEARCH-2: AND first, then OR. The OR form matches; chunks that also match the AND form (every term)
  // rank before partial matches inside each session/worktree tier.
  const rrf: Record<string, number> = scope === "project" ? { k: RRF_K } : {};
  const porter = (t: string[]): RankRow[] =>
    stmt(db.raw, porterRankSql(scope)).all({ ...filter, match: matchAny(t), all: matchAll(t), ...rrf }) as unknown as RankRow[];
  let pList = porter(terms);
  // D-SEARCH-4: no porter hit -> typo correction from the index vocabulary, then the porter pass again.
  if (pList.length === 0) {
    const fixed = typoTerms(db, terms.map((t) => t.slice(1, -2).replaceAll('""', '"')));
    if (fixed !== null) pList = porter(fixed);
  }
  // #1584 D-1584-CJK-SHORT-1: still no porter hit -> the chunks whose text holds a 1-2 letter CJK word of the query.
  if (pList.length === 0) {
    const words = cjkShortWords(terms);
    if (words.length > 0) pList = stmt(db.raw, CJK_SCAN).all({ ...filter, words: JSON.stringify(words), cap: offset + limit }) as unknown as RankRow[];
  }
  const tm = trigramMatch(q);
  const tList = tm === "" ? [] : (stmt(db.raw, TRI_RANK).all({ ...filter, match: tm }) as unknown as RankRow[]);

  // D-SEARCH-4: Reciprocal Rank Fusion (k = RRF_K) of the porter and trigram lists, inside the
  // session/worktree tiers; AND matches (full) stay first. Ties: better porter rank, newer source, ord.
  const fused = new Map<number, { r: RankRow; s: number; full: number; p: number }>();
  pList.forEach((r, i) => fused.set(Number(r.rid), { r, s: 1 / (RRF_K + i + 1), full: Number(r.full ?? 0), p: i }));
  tList.forEach((r, i) => {
    const e = fused.get(Number(r.rid));
    if (e) e.s += 1 / (RRF_K + i + 1);
    else fused.set(Number(r.rid), { r, s: 1 / (RRF_K + i + 1), full: 0, p: Number.MAX_SAFE_INTEGER });
  });
  const tier = (r: RankRow): number => (r.session_id === sessionId ? 2 : 0) + (r.worktree === ctx.worktree ? 1 : 0);
  const page = [...fused.values()]
    .sort((a, b) => tier(b.r) - tier(a.r) || b.full - a.full || b.s - a.s || a.p - b.p ||
      Number(b.r.source_id) - Number(a.r.source_id) || Number(a.r.ord) - Number(b.r.ord))
    .slice(offset, offset + limit);
  if (page.length === 0) return [];
  const rows = new Map<number, PageRow>();
  for (const r of stmt(db.raw, PAGE_ROWS).all({ ids: JSON.stringify(page.map((e) => Number(e.r.rid))) }) as unknown as PageRow[]) {
    rows.set(Number(r.rid), r);
  }
  return page.flatMap((e): Hit[] => {
    const r = rows.get(Number(e.r.rid));
    if (r === undefined) return []; // deleted since the ranking, by the upkeep or a purge (#1424 D-1424-UPKEEP-1)
    return [{ sourceId: Number(r.source_id), label: r.label, ord: Number(r.ord), snippet: highlight(r.body, q, SNIPPET_MAX_BYTES), score: e.s, full: e.full === 1 }];
  });
}

// Every chunk of the sources labelled `source` in scope, no MATCH (ADR-0009 §8.2: empty `queries`
// with source:"decision" returns every decision row in scope). D-HANDLE-SCOPE-2: `sourceIds` keeps only these rows. Order = the M19 rule without a score:
// current session first, current worktree, newest source first, ord asc. Bodies are read for the
// page rows only, as in QUERY.
const LIST = `
WITH p AS (
  SELECT c.rowid AS rid, c.source_id AS source_id, c.ord AS ord, s.session_id AS session_id,
         s.worktree AS worktree, s.label AS label
  FROM chunks c JOIN sources s ON s.id = c.source_id
  WHERE c.source_id IN (
    SELECT id FROM sources
    WHERE label = :source
      AND (:ids IS NULL OR id IN (SELECT value FROM json_each(:ids)))
      AND (:scope <> 'session' OR session_id = :session_id)
      AND (:scope <> 'worktree' OR worktree = :worktree))
  ORDER BY (s.session_id = :session_id) DESC, (s.worktree = :worktree) DESC, c.source_id DESC, c.ord ASC
  LIMIT :limit OFFSET :offset
)
SELECT p.source_id AS source_id, p.label AS label, p.ord AS ord, c.body AS body, 0 AS score
FROM p JOIN chunks c ON c.rowid = p.rid
ORDER BY (p.session_id = :session_id) DESC, (p.worktree = :worktree) DESC, p.source_id DESC, p.ord ASC`;

export function ftsListSource(
  db: DbHandle,
  source: string,
  scope: SearchScope,
  ctx: ProjectContext,
  sessionId: string,
  limit: number,
  offset: number,
  sourceIds?: readonly number[],
): Hit[] {
  const rows = db.raw.prepare(LIST).all({
    source,
    ids: sourceIds === undefined ? null : JSON.stringify(sourceIds),
    scope,
    session_id: sessionId,
    worktree: ctx.worktree,
    limit,
    offset,
  }) as unknown as QueryRow[];
  return rows.map((r) => ({
    sourceId: Number(r.source_id),
    label: r.label,
    ord: Number(r.ord),
    snippet: highlight(r.body, "", SNIPPET_MAX_BYTES),
    score: Number(r.score),
  }));
}

// D-SEARCH-7 (owner decision 2026-10-23; was impl/02 §9.3 clip-then-escape, #341/#963): the snippet is
// one contiguous slice of the stored text, never entity-encoded, chosen by term score and grown to
// whole blocks (src/core/store/snippet.ts). Prose stays within maxBytes; a fenced block may use up to
// SNIPPET_CODE_MAX_BYTES. Stopwords do not steer the window unless the query is only stopwords.
export function highlight(row: string, terms: string, maxBytes: number = SNIPPET_MAX_BYTES): string {
  const words = blankTokens(terms);
  const kept = words.filter((w) => !STOPWORDS.has(w.toLowerCase()));
  return buildSnippet(row, snippetTerms(kept.length > 0 ? kept : words), maxBytes, SNIPPET_CODE_MAX_BYTES, tokenMatches);
}

// #1523 (D-SEARCH-7): which words the store tokenizer matches for each term. A private in-memory table that the
// process keeps holds the words as one row, one word per line; highlight() marks each token a term matches, and
// the line of a mark is the word's index. A term is one quoted phrase. The FTS table reads its text from table c
// (external content), so 'delete-all' empties it without a second tokenizer pass.
let wordTable: { clear: StatementSync[]; ins: StatementSync[]; mark: StatementSync } | null = null;
function tokenMatches(words: readonly string[], terms: readonly string[]): number[][] {
  if (wordTable === null) {
    const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite") | undefined;
    if (sqlite === undefined) throw new CtxError("NO_SQLITE");
    const db = new sqlite.DatabaseSync(":memory:");
    db.exec(`CREATE TABLE c(body); CREATE VIRTUAL TABLE w USING fts5(body, content='c', ${FTS_TOKENIZE})`);
    wordTable = {
      clear: [db.prepare("INSERT INTO w(w) VALUES ('delete-all')"), db.prepare("DELETE FROM c")],
      ins: [db.prepare("INSERT INTO c(rowid, body) VALUES (1, ?)"), db.prepare("INSERT INTO w(rowid, body) VALUES (1, ?)")],
      mark: db.prepare("SELECT highlight(w, 0, char(2), '') AS h FROM w WHERE w MATCH ?"),
    };
  }
  const { clear, ins, mark } = wordTable;
  const doc = words.join("\n");
  for (const st of clear) st.run();
  for (const st of ins) st.run(doc);
  return terms.map((t) => {
    const out: number[] = [];
    const r = mark.get('"' + t.replaceAll('"', '""') + '"') as { h: string } | undefined;
    if (r === undefined) return out;
    for (let i = 0, line = 0; i < r.h.length; i++) {
      const c = r.h.charCodeAt(i);
      if (c === 10) line++;
      else if (c === 2 && out[out.length - 1] !== line) out.push(line);
    }
    return out;
  });
}

// ---- ctx_search sort:"timeline" (ADR-0009 §8.1 rules 2-6, DECISIONS-r9 M14-M18, D-M2-3, D-M2-T3-1) ----

// Shared scope filter (rule 2). Each source query fetches its own rows newer than `after` up to and
// including the timestamp group of its limit-th row (rule 3, never clipped inside a group), oldest first.
const TL_SCOPE = `
    AND (:scope <> 'session' OR session_id = :session_id)
    AND (:scope <> 'worktree' OR worktree = :worktree)`;

const TL_EVENTS = `
WITH e AS (
  SELECT seq, kind, key, path, body, created_at FROM events
  WHERE created_at > :after${TL_SCOPE}
    AND (:source IS NULL OR kind = :source)
)
SELECT seq, kind, key, path, body, created_at FROM e
WHERE created_at <= IFNULL((SELECT created_at FROM e ORDER BY created_at, seq LIMIT 1 OFFSET :off), created_at)
ORDER BY created_at ASC, seq ASC`;

const TL_SOURCES = `
WITH s AS (
  SELECT id, label, created_ts FROM sources
  WHERE created_ts > :after${TL_SCOPE}
    AND (:source IS NULL OR label = :source)
    AND (:ids IS NULL OR id IN (SELECT value FROM json_each(:ids)))
    AND label <> :reserved
)
SELECT id, label, created_ts FROM s
WHERE created_ts <= IFNULL((SELECT created_ts FROM s ORDER BY created_ts, id LIMIT 1 OFFSET :off), created_ts)
ORDER BY created_ts ASC, id ASC`;

// First chunk of each listed source: the row body a content timeline line shows.
// #1682 D-1682-TL-FIRST-CHUNK-1: source_id and ord are UNINDEXED in FTS5, so this form walks every chunk of the store. A v12
// store names the row: the source's first chunk is the one at its span's start (TL_FIRST_BY_SPAN, one rowid lookup per
// source, kept only when it carries the source id and ord 0); a source it does not answer (no span, a store below v12, a
// span that no longer starts at ord 0) is read by this form, for those sources alone.
const TL_FIRST_CHUNK = `
SELECT source_id, body FROM chunks WHERE ord = 0 AND source_id IN (SELECT value FROM json_each(:ids))`;
const TL_FIRST_BY_SPAN = `
SELECT s.id AS source_id, c.body FROM sources s CROSS JOIN chunks c ON c.rowid = s.chunk_lo
WHERE s.id IN (SELECT value FROM json_each(:ids)) AND s.chunk_lo IS NOT NULL AND c.source_id = s.id AND c.ord = 0`;

// Content rows skip the reserved "decision" chunk sources: a decision already is a journal row
// (D-M4-arch-5), so source:"decision" and the unfiltered timeline show it once.
// Rows remain past the page when either DB source has a row newer than the page's last timestamp.
const TL_MORE = `
SELECT EXISTS(SELECT 1 FROM events WHERE created_at > :after${TL_SCOPE} AND (:source IS NULL OR kind = :source))
    OR EXISTS(SELECT 1 FROM sources WHERE created_ts > :after${TL_SCOPE} AND (:source IS NULL OR label = :source)
                 AND (:ids IS NULL OR id IN (SELECT value FROM json_each(:ids))) AND label <> :reserved) AS more`;

interface EventTlRow { seq: number; kind: string; key: string | null; path: string | null; body: string | null; created_at: number; }
interface SourceTlRow { id: number; label: string; created_ts: number; }

// Rule 5: timestamp asc; journal rows (seq asc) before rows without seq at one timestamp; then
// content rows by sourceId asc; then auto-memory rows by path asc. Same input, same order.
function timelineOrder(a: TimelineRow, b: TimelineRow): number {
  if (a.ts !== b.ts) return a.ts - b.ts;
  const ca = a.seq !== null ? 0 : a.sourceId !== null ? 1 : 2;
  const cb = b.seq !== null ? 0 : b.sourceId !== null ? 1 : 2;
  if (ca !== cb) return ca - cb;
  if (ca === 0) return (a.seq as number) - (b.seq as number);
  if (ca === 1) return (a.sourceId as number) - (b.sourceId as number);
  const pa = a.path ?? "";
  const pb = b.path ?? "";
  return pa < pb ? -1 : pa > pb ? 1 : 0;
}

// impl/00 §4 + D-M2-3 (memory: already scope-filtered auto-memory rows, last argument) + D-M2-T3-1
// (returns the page and whether rows remain). Every row label is a `source` value: content = the
// source label, journal = its kind (so source:"decision" selects kind "decision", D3), memory = as
// given. `after` = epoch-ms cursor (M18): rows with ts <= after are dropped; null starts at the
// oldest row. The page holds `limit` rows, extended to the end of its last timestamp group (rule 6).
// D-HANDLE-SCOPE-2: `sourceIds` keeps only these content rows (a handle names one source).
export function ftsQueryTimeline(
  db: DbHandle,
  scope: SearchScope,
  ctx: ProjectContext,
  sessionId: string,
  limit: number,
  after: number | null,
  source: string | undefined,
  memory: TimelineRow[],
  sourceIds?: readonly number[],
): { rows: TimelineRow[]; more: boolean } {
  const filter = {
    scope,
    session_id: sessionId,
    worktree: ctx.worktree,
    source: source ?? null,
  };
  const only = { ids: sourceIds === undefined ? null : JSON.stringify(sourceIds) };
  const from = after ?? -1;
  const reserved = DECISION_SOURCE;
  const off = limit - 1;
  const merged: TimelineRow[] = [];

  for (const e of db.raw.prepare(TL_EVENTS).all({ ...filter, after: from, off }) as unknown as EventTlRow[]) {
    merged.push({
      origin: "session",
      ts: Number(e.created_at),
      seq: Number(e.seq),
      sourceId: null,
      path: e.path,
      label: e.kind,
      text: e.body ?? e.key ?? e.path ?? "",
    });
  }

  const srcRows = db.raw.prepare(TL_SOURCES).all({ ...filter, ...only, after: from, off, reserved }) as unknown as SourceTlRow[];
  if (srcRows.length > 0) {
    const bodies = new Map<number, string>();
    const want = srcRows.map((r) => Number(r.id));
    if (hasChunkSpan(db.raw)) {
      for (const c of db.raw.prepare(TL_FIRST_BY_SPAN).all({ ids: JSON.stringify(want) }) as unknown as Array<{ source_id: number; body: string }>) {
        bodies.set(Number(c.source_id), c.body);
      }
    }
    const rest = want.filter((id) => !bodies.has(id));
    if (rest.length > 0) {
      for (const c of db.raw.prepare(TL_FIRST_CHUNK).all({ ids: JSON.stringify(rest) }) as unknown as Array<{ source_id: number; body: string }>) {
        bodies.set(Number(c.source_id), c.body);
      }
    }
    for (const r of srcRows) {
      const id = Number(r.id);
      merged.push({ origin: "content", ts: Number(r.created_ts), seq: null, sourceId: id, path: null, label: r.label, text: bodies.get(id) ?? "" });
    }
  }

  for (const m of memory) {
    // D-MEMORY-SOURCE-1: a source names a memory file by its label or by its shown form ("memory AGENTS.md").
    if (m.ts > from && (source === undefined || m.label === source || MEMORY_LABEL_PREFIX + m.label === source)) merged.push(m);
  }

  merged.sort(timelineOrder);
  let end = Math.min(limit, merged.length);
  if (end > 0) {
    const last = merged[end - 1].ts;
    while (end < merged.length && merged[end].ts === last) end++;
  }
  const rows = merged.slice(0, end);
  if (rows.length === 0) return { rows, more: false };
  if (merged.length > end) return { rows, more: true };
  const res = db.raw.prepare(TL_MORE).get({ ...filter, ...only, after: rows[rows.length - 1].ts, reserved }) as { more: number };
  return { rows, more: Number(res.more) === 1 };
}

// ---- In-memory BM25 (impl/05 §5 step 2, DECISIONS-r9 F1) ----

// Scratch table: one contentless column with the store's tokenizer. bm25() reads only the indexed
// columns, and every other chunks column is UNINDEXED, so the scores equal the chunks table's to the
// bit; the scratch table skips the four UNINDEXED columns and the stored copy of each text
// (DEVIATIONS D-M7-FT-1: 1 MiB / 10.7k texts 18.6 -> 12.8 ms). rowid = index + 1.
const RANK_DDL = `CREATE VIRTUAL TABLE r USING fts5(body, ${FTS_TOKENIZE}, content='')`;
const RANK_INSERT = "INSERT INTO r(rowid, body) VALUES (?, ?)";
const RANK_QUERY = "SELECT rowid AS id, bm25(r) AS bm FROM r WHERE r MATCH ?";

// Scores a plain text set with the same tokenizer and BM25 as ftsQuery, in a private in-memory DB.
// Returns one score per input text, same index: -bm25 (> 0) for a match, 0 for no match.
// mode "any" (D-M7-SV-5): a text matches when it holds any word of q; BM25 IDF weighs rare words up.
export function rankTexts(texts: string[], q: string, mode: "all" | "any" = "all"): number[] {
  const scores = texts.map(() => 0);
  const match = mode === "any" ? matchAny(distinctTerms(q)) : matchAll(quotedTerms(q));
  if (match === "" || texts.length === 0) return scores;
  const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite") | undefined;
  if (sqlite === undefined) throw new CtxError("NO_SQLITE");
  const mem = new sqlite.DatabaseSync(":memory:");
  try {
    mem.exec(RANK_DDL);
    const ins = mem.prepare(RANK_INSERT);
    mem.exec("BEGIN");
    for (let i = 0; i < texts.length; i++) ins.run(i + 1, texts[i]);
    mem.exec("COMMIT");
    for (const r of mem.prepare(RANK_QUERY).all(match) as unknown as Array<{ id: number; bm: number }>) {
      scores[Number(r.id) - 1] = -r.bm;
    }
    return scores;
  } finally {
    mem.close();
  }
}

// D-CR3-HANDLE-1: the short stable id of a stored source: "s" + its sources.id (AUTOINCREMENT, never reused)
// in base 36. The id is the row key, so it is stored and stable for the life of the row.
const BASE36 = "0123456789abcdefghijklmnopqrstuvwxyz";
export const SOURCE_ID_PREFIX = "s";
const LABEL_SUFFIX_SEP = "#";

export function sourceHandle(id: number): string {
  return SOURCE_ID_PREFIX + id.toString(36);
}

// The inverse of sourceHandle, or null. Digit by digit, no regex.
export function parseSourceHandle(s: string): number | null {
  if (!s.startsWith(SOURCE_ID_PREFIX) || s.length <= SOURCE_ID_PREFIX.length || s.length > SOURCE_ID_PREFIX.length + SOURCE_HANDLE_MAX_DIGITS) return null;
  let n = 0;
  for (const ch of s.slice(SOURCE_ID_PREFIX.length)) {
    const d = BASE36.indexOf(ch);
    if (d < 0) return null;
    n = n * 36 + d;
  }
  return n > 0 && sourceHandle(n) === s ? n : null;
}

// D-PATH-LABEL-1: the one label form of a path source on every OS: forward slashes. A backslash is a separator
// only on Windows, but the label is a name the agent types back, so it has one spelling everywhere.
export function pathLabel(p: string): string {
  return p.includes("\\") ? p.split("\\").join("/") : p;
}

// D-SEARCH-SCOPE-PICK-1 (#1390): the rows a `source` value may name; scope "project" = every row of the db.
export interface PickScope { scope: SearchScope; sessionId: string; worktree: string }
const EVERY_ROW: PickScope = { scope: "project", sessionId: "", worktree: "" };
const IN_SCOPE = "(:scope <> 'session' OR session_id = :session_id) AND (:scope <> 'worktree' OR worktree = :worktree)";
const scopeArgs = (w: PickScope): { scope: string; session_id: string; worktree: string } => ({ scope: w.scope, session_id: w.sessionId, worktree: w.worktree });

function labelStored(db: DbHandle, label: string, w: PickScope): boolean {
  return stmt(db.raw, "SELECT 1 AS x FROM sources WHERE label = :label AND " + IN_SCOPE + " LIMIT 1").get({ label, ...scopeArgs(w) }) !== undefined;
}

/**
 * D-PATH-LABEL-1: the stored label a `source` argument names by its spelling: the argument itself when a row has
 * it, else its forward-slash form (a backslash path from a Windows agent), else the argument as given.
 * ctx_purge uses this alone; ctx_search adds the id and "#" suffix forms in resolveSourceLabel.
 */
export function storedLabel(db: DbHandle, source: string, w: PickScope = EVERY_ROW): string {
  if (labelStored(db, source, w)) return source;
  const canon = pathLabel(source);
  return canon !== source && labelStored(db, canon, w) ? canon : source;
}

/** D-LABEL-HANDLE-1: what a `source` argument named: the label, the newest row id with it, and the other source
 * whose handle has the same spelling (the value is a label here and a handle there), if any. */
export interface SourcePick {
  label: string;
  id: number | null;
  via: "label" | "handle" | "suffix" | "none";
  other: { id: number; label: string } | null;
}

function newestId(db: DbHandle, label: string, w: PickScope): number | null {
  const row = stmt(db.raw, "SELECT id FROM sources WHERE label = :label AND " + IN_SCOPE + " ORDER BY id DESC LIMIT 1").get({ label, ...scopeArgs(w) }) as { id: number } | undefined;
  return row === undefined ? null : Number(row.id);
}

function labelOfId(db: DbHandle, id: number, w: PickScope): string | null {
  const row = stmt(db.raw, "SELECT label FROM sources WHERE id = :id AND " + IN_SCOPE).get({ id, ...scopeArgs(w) }) as { label: string } | undefined;
  return row === undefined ? null : row.label;
}

function pickIn(db: DbHandle, source: string, suffix: boolean, w: PickScope): SourcePick {
  const named = storedLabel(db, source, w);
  const id = parseSourceHandle(source);
  const own = newestId(db, named, w);
  if (own !== null) {
    // The collision note names the handle's source wherever it is stored (the bytes of D-LABEL-HANDLE-1 stay).
    const otherLabel = id === null || id === own ? null : labelOfId(db, id, EVERY_ROW);
    return { label: named, id: own, via: "label", other: otherLabel === null || otherLabel === named ? null : { id: id as number, label: otherLabel } };
  }
  if (id !== null) {
    const label = labelOfId(db, id, w);
    if (label !== null) return { label, id, via: "handle", other: null };
  }
  if (suffix) {
    const prefix = named + LABEL_SUFFIX_SEP;
    const rows = stmt(db.raw, "SELECT id, label FROM sources WHERE substr(label, 1, :n) = :prefix AND " + IN_SCOPE + " ORDER BY id DESC").all({ n: prefix.length, prefix, ...scopeArgs(w) }) as Array<{ id: number; label: string }>;
    for (const r of rows) {
      if (r.label.lastIndexOf(LABEL_SUFFIX_SEP) === named.length) return { label: r.label, id: Number(r.id), via: "suffix", other: null };
    }
  }
  return { label: source, id: null, via: "none", other: null };
}

// D-LABEL-HANDLE-1 (replaces the order of D-CR3-HANDLE-1): the source a `source` argument names, in this order:
// a stored label (either slash form, D-PATH-LABEL-1) - what the user typed wins -, then the short id of a stored
// row, then (with `suffix`) a label without its "#<call id>" suffix (the newest such source). No match -> the
// argument as given, id null. ctx_purge passes suffix false: a delete names one label exactly.
// D-SEARCH-SCOPE-PICK-1 (#1390): with `w`, that order runs inside the asked scope first, then over every row, so a
// match in another scope never hides the one in this scope.
export function pickSource(db: DbHandle, source: string, suffix = true, w: PickScope = EVERY_ROW): SourcePick {
  if (w.scope !== "project") {
    const here = pickIn(db, source, suffix, w);
    if (here.via !== "none") return here;
  }
  return pickIn(db, source, suffix, EVERY_ROW);
}

/** D-LABEL-HANDLE-1: the one line a reply adds when a value is a label here and another source's handle. */
export function collisionLine(value: string, pick: SourcePick): string | null {
  if (pick.other === null || pick.id === null) return null;
  return "Source " + JSON.stringify(value) + ": used the label " + shownLabel(pick.label, null) + " (" + sourceHandle(pick.id) + "); handle " +
    sourceHandle(pick.other.id) + " is " + shownLabel(pick.other.label, null) + (isLongLabel(pick.other.label) ? ", search it by its full label." : ", search it with source:" + JSON.stringify(pick.other.label) + ".");
}

/** D-LABEL-HANDLE-2: the byte page [start, end) of a label, both ends on a whole code point. */
export function labelPage(label: string, offset: number, max: number): { text: string; next: number | null; total: number } {
  const buf = Buffer.from(label, "utf8");
  let start = Math.min(offset, buf.length);
  while (start < buf.length && (buf[start] & 0xc0) === 0x80) start++;
  let end = Math.min(start + max, buf.length);
  while (end < buf.length && end > start && (buf[end] & 0xc0) === 0x80) end--;
  return { text: buf.subarray(start, end).toString("utf8"), next: end < buf.length ? end : null, total: buf.length };
}

/** The label pickSource names (ctx_search order, "#" suffix form included). */
export function resolveSourceLabel(db: DbHandle, source: string): string {
  return pickSource(db, source).label;
}

// D-LABEL-HANDLE-2: 17006 -> "17,006". Digit groups by hand (no Intl, no regex).
export function groupDigits(n: number): string {
  const s = String(Math.trunc(n));
  let out = "";
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += ",";
    out += s[i];
  }
  return out;
}

// The head of a string within `max` UTF-8 bytes, ending on a whole code point.
export function headBytes(s: string, max: number): string {
  let out = "";
  let used = 0;
  for (const ch of s) {
    const n = Buffer.byteLength(ch, "utf8");
    if (used + n > max) break;
    out += ch;
    used += n;
  }
  return out;
}

export function isLongLabel(label: string): boolean {
  return Buffer.byteLength(label, "utf8") > ECHO_MAX_BYTES;
}

/** D-LABEL-HANDLE-2: "label (17,006 B): label-xxxx…" - the size and head of a long label; the row keeps it whole. */
export function labelPreview(label: string): string {
  return "label (" + groupDigits(Buffer.byteLength(label, "utf8")) + " B): " + headBytes(label, LABEL_PREVIEW_BYTES) + "\u2026";
}

/** D-LABEL-HANDLE-2: how a reply names a source: its label, or for a long label its handle and a preview. */
export function shownLabel(label: string, id: number | null): string {
  if (!isLongLabel(label)) return label;
  return (id === null ? "" : sourceHandle(id) + " ") + "[" + labelPreview(label) + "]";
}

/** D-LABEL-HANDLE-1/2: the second part of a ctx_index reply for one source: its label, or a long label's preview. */
export function indexedLabelLine(label: string, id: number): string {
  if (!isLongLabel(label)) return "Label: " + label;
  return "Its label (" + groupDigits(Buffer.byteLength(label, "utf8")) + " B): " + headBytes(label, LABEL_PREVIEW_BYTES) +
    "\u2026; ctx_search({queries:[], source:" + JSON.stringify(sourceHandle(id)) + "}) reads it whole.";
}

/** D-LABEL-HANDLE-2: the `source` value a reply hands back (a cursor): the label, or the handle of a long one. */
export function sourceArg(label: string, id: number | null): string {
  return id !== null && isLongLabel(label) ? sourceHandle(id) : label;
}

/** D-LABEL-HANDLE-2: one stored source row by id, for the source card. */
export function sourceCardRow(db: DbHandle, id: number): { label: string; bytes: number; chunks: number; kind: string } | null {
  const row = stmt(db.raw, "SELECT label, bytes_total, chunk_count, kind FROM sources WHERE id = ?").get(id) as { label: string; bytes_total: number; chunk_count: number; kind: string } | undefined;
  return row === undefined ? null : { label: row.label, bytes: Number(row.bytes_total), chunks: Number(row.chunk_count), kind: row.kind };
}

/** D-CR3-RESUME-1: this session's stored sources, newest first (id, label, bytes). */
/** D-SEC-SEARCH-RULES-1 (L5): the stored sources a path names (ctx_index path or folder) past `afterId`, in id order, with
 *  the worktree each label is relative to. */
export function pathSources(db: DbHandle, afterId = 0): Array<{ id: number; worktree: string; label: string }> {
  const rows = stmt(db.raw, "SELECT id, worktree, label FROM sources WHERE id > ? AND kind = 'path' ORDER BY id").all(afterId) as Array<{ id: number; worktree: string; label: string }>;
  return rows.map((r) => ({ id: Number(r.id), worktree: r.worktree, label: r.label }));
}

export function listSessionSources(db: DbHandle, sessionId: string, limit: number): Array<{ id: number; label: string; bytes: number }> {
  const rows = stmt(db.raw, "SELECT id, label, bytes_total FROM sources WHERE session_id = ? ORDER BY id DESC LIMIT ?").all(sessionId, limit) as Array<{ id: number; label: string; bytes_total: number }>;
  return rows.map((r) => ({ id: Number(r.id), label: r.label, bytes: Number(r.bytes_total) }));
}

// ---------- r3-ledger line units ----------

/** Store one output's line units, batched like ftsInsert (at most INDEX_WRITE_CHUNK bytes per withWrite). */
export function insertUnits(db: DbHandle, sourceId: number, sessionId: string, units: ReadonlyArray<{ ord: number; body: string }>): void {
  let start = 0;
  while (start < units.length) {
    let end = start;
    let bytes = 0;
    while (end < units.length && (end === start || bytes + (units[end] as { body: string }).body.length <= INDEX_WRITE_CHUNK)) {
      bytes += (units[end] as { body: string }).body.length;
      end++;
    }
    const from = start;
    withWrite(db, (h) => {
      const ins = h.raw.prepare("INSERT INTO line_units(body, source_id, session_id, ord) VALUES (?, ?, ?, ?)");
      let lo = Number.MAX_SAFE_INTEGER;
      let hi = 0;
      for (let i = from; i < end; i++) {
        const u = units[i] as { ord: number; body: string };
        const rid = Number(ins.run(u.body, sourceId, sessionId, u.ord).lastInsertRowid);
        if (rid < lo) lo = rid;
        if (rid > hi) hi = rid;
      }
      // D-1401-UNITS-SPAN-1: the source row keeps the rowid span of its units (same transaction), for queryUnits.
      h.raw.prepare("UPDATE sources SET unit_lo = min(coalesce(unit_lo, ?), ?), unit_hi = max(coalesce(unit_hi, ?), ?) WHERE id = ?")
        .run(lo, lo, hi, hi, sourceId);
    });
    start = end;
  }
}

// D-1330-RECALL-PROMPT-1 (#1330): the recall query text is the current prompt only, never the session goal (first
// prompt): its first RECALL_QUERY_MAX_TERMS distinct non-stopword words, split as quotedTerms splits them (a prompt
// made only of stopwords keeps them, as searchTerms does). A 30 KB prompt costs the same as a 64-word one.
// dispatch.ts (turn-boundary recall) and resume.ts (ctx_resume) both rank line units by this text.
export function recallQueryText(prompt: string): string {
  const kept = new Set<string>();
  const all = new Set<string>();
  const add = (w: string): void => {
    if (all.size < RECALL_QUERY_MAX_TERMS) all.add(w);
    if (!STOPWORDS.has(w.toLowerCase())) kept.add(w);
  };
  let cur = "";
  for (const ch of prompt) {
    if (kept.size >= RECALL_QUERY_MAX_TERMS) break;
    if (ch.trim() === "" || ch === "\u0000") {
      if (cur !== "") add(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur !== "" && kept.size < RECALL_QUERY_MAX_TERMS) add(cur);
  return [...(kept.size > 0 ? kept : all)].join(" ");
}

/** #1394: the newest sources id (0 when none); the unit recall boundary a compaction records. */
export function readMaxSourceId(db: DbHandle): number {
  const row = db.raw.prepare("SELECT COALESCE(MAX(id), 0) AS n FROM sources").get() as { n: number };
  return Number(row.n);
}

// D-1504-RECALL-ROOM-1 (#1504): the bytes of the shortest unit line beyond its label: "@", " line ", "1" (ord 0),
// ":\n", a body of one byte or more, and the line's newline.
const UNIT_LINE_MIN_EXTRA = 12;

// D-1504-RECALL-ROOM-1 (#1504): the clock check of a ranking with a deadline. node:sqlite has no interrupt or progress
// handler, so the rank statement calls a JS function, and past the deadline it throws, which stops the statement.
// SQLite calls it only for matches whose rowid is a multiple of RANK_CLOCK_EVERY (the OR stops at the cheap test), so
// the check costs about one call per RANK_CLOCK_EVERY matches. The number is prime: a match pattern that repeats every
// p lines still reaches a multiple of it unless p is one too.
const RANK_CLOCK_FN = "ctx_rank_clock";
const RANK_CLOCK_EVERY = 1021;
const clocked = new WeakSet<DatabaseSync>();
const rankClock = { deadline: Number.POSITIVE_INFINITY, stopped: false };
const RANK_STOPPED = new Error("queryUnits: ranking past its deadline");

function withRankClock(raw: DatabaseSync): void {
  if (clocked.has(raw)) return;
  raw.function(RANK_CLOCK_FN, { deterministic: false }, () => {
    if (performance.now() <= rankClock.deadline) return 1;
    rankClock.stopped = true;
    throw RANK_STOPPED;
  });
  clocked.add(raw);
}

export interface UnitRankOpts {
  room?: number; // bytes the recall block has left for unit lines; under the shortest unit line, no ranking
  deadline?: number; // performance.now() time; a ranking past it gives no units (never a partial ranking)
  startBy?: number; // D-1623-RANK-START-1: performance.now() time; a ranking that would start at or after it starts none
}

/** One ranked query over this session's line units (any-word form); best first, -bm25 as the score. */
export function queryUnits(
  db: DbHandle, sessionId: string, q: string, limit: number, maxSourceId: number = Number.MAX_SAFE_INTEGER,
  opts: UnitRankOpts = {},
): UnitCandidate[] {
  const match = matchAny(searchTerms(q));
  if (match === "" || sessionId === "") return [];
  // #1394: maxSourceId keeps out units of outputs stored after the latest compaction (still in live context).
  // D-1401-UNITS-SPAN-1 (#1401): the rank reads only the rowid span of this session's units (the sources rows keep
  // each output's span), so other sessions' units outside it cost nothing, and a session with no units costs no query.
  // D-1455-RECALL-RANK-1 (#1455): the rank reads the FTS index only (rowid and bm25), never a content row; recall then
  // reads the content row only of the ranked rows inside this session's spans, checks session_id and the boundary on
  // each, and stops at `limit`. The cost follows the limit, not the number of matches. bm25 takes its statistics from
  // the whole table, so the scores and the top `limit` are the ones the store-wide query gave.
  if (limit <= 0) return [];
  // D-1504-RECALL-ROOM-1 (#1504): a deadline already past ranks nothing.
  const { room, deadline, startBy } = opts;
  if (deadline !== undefined && performance.now() >= deadline) return [];
  // D-1623-RANK-START-1 (#1623): the deadline clock runs in the WHERE clause, so it cannot stop bm25's first step, the
  // document counts of the query terms over the whole table; a ranking that starts late enough runs past its deadline.
  if (startBy !== undefined && performance.now() >= startBy) return [];
  const spans = stmt(db.raw,
    "SELECT unit_lo AS lo, unit_hi AS hi, coalesce(length(CAST(label AS BLOB)), 0) AS lb FROM sources WHERE session_id = ? AND id <= ? AND unit_lo IS NOT NULL ORDER BY unit_lo",
  ).all(sessionId, maxSourceId) as Array<{ lo: number; hi: number; lb: number }>;
  // D-1504-RECALL-ROOM-1 (#1504): every unit line of this session is at least its shortest label plus
  // UNIT_LINE_MIN_EXTRA bytes. With less room than that, pickUnits would take no unit, so the ranking is skipped.
  if (room !== undefined) {
    let shortest = Number.POSITIVE_INFINITY;
    for (const sp of spans) shortest = Math.min(shortest, Number(sp.lb));
    if (room < shortest + UNIT_LINE_MIN_EXTRA) return [];
  }
  const los: number[] = [];
  const his: number[] = [];
  for (const sp of spans) {
    const lo = Number(sp.lo);
    const hi = Number(sp.hi);
    const end = his.length - 1;
    if (end >= 0 && lo <= his[end] + 1) his[end] = Math.max(his[end], hi);
    else { los.push(lo); his.push(hi); }
  }
  if (los.length === 0) return [];
  const inSpan = (id: number): boolean => {
    let a = 0;
    let b = los.length - 1;
    while (a <= b) {
      const m = (a + b) >> 1;
      if (id < los[m]) b = m - 1;
      else if (id > his[m]) a = m + 1;
      else return true;
    }
    return false;
  };
  if (deadline !== undefined) withRankClock(db.raw);
  const rank = stmt(db.raw, deadline === undefined
    ? "SELECT rowid AS id, -bm25(line_units) AS score FROM line_units WHERE line_units MATCH ? AND rowid BETWEEN ? AND ? ORDER BY bm25(line_units) LIMIT ?"
    : "SELECT rowid AS id, -bm25(line_units) AS score FROM line_units WHERE line_units MATCH ? AND rowid BETWEEN ? AND ? AND (rowid % " + RANK_CLOCK_EVERY + " <> 0 OR " + RANK_CLOCK_FN + "()) ORDER BY bm25(line_units) LIMIT ?");
  const rankAll = (window: number): Array<{ id: number; score: number }> | null => {
    if (deadline === undefined) return rank.all(match, los[0], his[his.length - 1], window) as Array<{ id: number; score: number }>;
    rankClock.deadline = deadline;
    rankClock.stopped = false;
    try {
      return rank.all(match, los[0], his[his.length - 1], window) as Array<{ id: number; score: number }>;
    } catch (err) {
      if (rankClock.stopped) return null;
      throw err;
    } finally {
      rankClock.deadline = Number.POSITIVE_INFINITY;
      rankClock.stopped = false;
    }
  };
  const unit = stmt(db.raw, "SELECT source_id, session_id, ord, body FROM line_units WHERE rowid = ?");
  const labelOf = stmt(db.raw, "SELECT label FROM sources WHERE id = ?");
  const labels = new Map<number, string>();
  const read = new Map<number, UnitCandidate | null>();
  const load = (id: number, score: number): UnitCandidate | null => {
    const r = unit.get(id) as { source_id: number; session_id: string; ord: number; body: string } | undefined;
    const sourceId = r === undefined ? 0 : Number(r.source_id);
    if (r === undefined || r.session_id !== sessionId || sourceId > maxSourceId) return null;
    let label = labels.get(sourceId);
    if (label === undefined) {
      label = (labelOf.get(sourceId) as { label: string } | undefined)?.label ?? "";
      labels.set(sourceId, label);
    }
    return { sourceId, ord: Number(r.ord), label, body: r.body, score };
  };
  // The rank window starts at twice the limit and grows only when other sessions' rows inside the span fill it.
  for (let window = limit * 2; ; window *= 4) {
    const ranked = rankAll(window);
    if (ranked === null) return []; // D-1504-RECALL-ROOM-1: past the deadline, no partial ranking
    const out: UnitCandidate[] = [];
    for (const r of ranked) {
      const id = Number(r.id);
      if (!inSpan(id)) continue;
      let u = read.get(id);
      if (u === undefined) {
        u = load(id, r.score);
        read.set(id, u);
      }
      if (u !== null) {
        out.push(u);
        if (out.length === limit) return out;
      }
    }
    if (ranked.length < window) return out;
  }
}
