// impl/05 §5, DECISIONS-r9 F1 (in-memory form), ADR-0016 (whole chunks, budgeted greedy, equal score
// -> newest first), ADR-0009 §4 (an item that does not fit is skipped; smaller ones may still fit),
// DEVIATIONS D-M2-6, D-M2-T3-1 (rankTexts), D-M2-T8-1.
// Reduction is selection of whole chunks; nothing is cut. The full text stays indexed and `more`
// names the search that reaches every chunk that was not selected.
import { ECHO_MAX_BYTES } from "../contracts/constants.ts";
import type { Chunk, DbHandle } from "../contracts/types.ts";
import { rankTexts, sourceChunkRows } from "../store/fts.ts";

export interface Selection { text: string; more: string | null; }

const READ_LABEL = "SELECT label FROM sources WHERE id = ?";
// Selected chunks are joined by one newline; its byte is charged to the budget.
const SEP = "\n";
const SEP_BYTES = 1;

/** DB form: the chunks of one stored source, selected against `intent` within `budget` bytes. */
/** D-1575-INTENT-ANY-1: `anyWord` ranks by any intent word when no chunk holds them all; `topBudget` is the room for the
 *  best matching chunk when it is larger than `budget` (a full MAX_CHUNK_BYTES chunk never fits a preview budget).
 *  D-1661-OMP-STATUS-1: `status` is a line that ends the text; withStatus says when. */
export interface SelectOpts { anyWord?: boolean; topBudget?: number; status?: string }

/** D-1661-OMP-STATUS-1 (#1661): `pick(budget)` with `status` as its last line, in no more bytes than `pick(budget)` alone: the
 *  line takes the place of what no longer fits beside it. A text that shows the status already, or is shorter than it, stays. */
export function withStatus(pick: (budget: number) => string, budget: number, status: string | undefined): string {
  const text = pick(budget);
  if (status === undefined || text.includes(status)) return text;
  const room = Buffer.byteLength(text, "utf8") - Buffer.byteLength(status, "utf8");
  if (room < 0) return text;
  const rest = pick(room - SEP_BYTES);
  return rest === "" ? status : rest + SEP + status;
}

export function selectChunks(db: DbHandle, sourceId: number, intent: string, budget: number, opts: SelectOpts = {}): Selection {
  const rows = sourceChunkRows(db.raw, sourceId); // D-1572-CHUNK-SPAN-1
  if (rows.length === 0) return { text: "", more: null };
  const chunks: Chunk[] = rows.map((r) => ({ ord: Number(r.ord), text: r.body, bytes: Buffer.byteLength(r.body, "utf8") }));
  const row = db.raw.prepare(READ_LABEL).get(sourceId) as { label: string } | undefined;
  return select(chunks, intent, budget, row?.label, undefined, opts);
}

/**
 * In-memory form (DECISIONS-r9 F1): same scoring, selection, `more` rule and shape, no DB access.
 * `source` is the label the caller will store the chunks under; it goes into the `more` line.
 */
// `rankQuery` (D-M7-SV-5): when given, chunks rank by any word of it instead of all words of `intent`;
// the `more` line still names `intent`.
export function selectChunksInMemory(chunks: Chunk[], intent: string, budget: number, source?: string, rankQuery?: string, status?: string): Selection {
  return select(chunks, intent, budget, source, rankQuery, { status });
}

function select(chunks: Chunk[], intent: string, budget: number, label: string | undefined, rankQuery?: string, opts: SelectOpts = {}): Selection {
  if (chunks.length === 0) return { text: "", more: null };
  // Step 2: one BM25 for both forms, the store's own (same tokenizer as the chunks table).
  const texts = chunks.map((c) => c.text);
  let scores = rankQuery === undefined ? rankTexts(texts, intent) : rankTexts(texts, rankQuery, "any");
  // D-1575-INTENT-ANY-1 (#1575): no chunk holds every word of the intent ("find the NEEDLE line": no chunk says "find"),
  // so every score was 0 and the newest chunks came back without the line. Then the chunks rank by any word, rare
  // words weighed up by BM25, as ctx_search ranks a query no row holds whole.
  if (opts.anyWord === true && rankQuery === undefined && scores.every((x) => x === 0)) scores = rankTexts(texts, intent, "any");
  // Step 3: score descending; equal score -> later chunk first (ADR-0016 "newest first").
  const order = chunks.map((_, i) => i).sort((a, b) => scores[b] - scores[a] || chunks[b].ord - chunks[a].ord);
  let skipped = false;
  const pick = (room: number): string => {
    const picked: Chunk[] = [];
    let used = 0;
    for (const i of order) {
      const cost = chunks[i].bytes + (picked.length > 0 ? SEP_BYTES : 0);
      // D-1575-INTENT-ANY-1: the best match comes back whole even when it is larger than the preview budget.
      if (picked.length === 0 && i === order[0] && scores[i] > 0 && opts.topBudget !== undefined && cost > room && cost <= opts.topBudget) {
        picked.push(chunks[i]);
        used += cost;
        continue;
      }
      if (used + cost > room) {
        skipped = true;
        continue;
      }
      picked.push(chunks[i]);
      used += cost;
    }
    // Step 5: reading order, not score order.
    picked.sort((a, b) => a.ord - b.ord);
    return picked.map((c) => c.text).join(SEP);
  };
  const text = withStatus(pick, budget, opts.status);
  // Step 4.
  return { text, more: skipped ? moreLine(intent, label) : null };
}

export function moreLine(intent: string, label: string | undefined): string {
  const source = label === undefined ? "" : ", source:" + JSON.stringify(label);
  // D-NO-LOSSY-CUT-2: a long intent is not echoed (the caller holds it), the same `[...]` as the ctx_batch footer.
  const query = Buffer.byteLength(intent, "utf8") > ECHO_MAX_BYTES ? "..." : JSON.stringify(intent);
  return "ctx_search({queries:[" + query + "]" + source + "})";
}
