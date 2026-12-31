// DECISIONS-r11 (B) turn-boundary recall ("push, not pull"). After a compaction a model does not call a
// tool for state it does not know it lost (0 of 50 clean T-CMP sessions), so the hook pushes the rows the
// next prompt asks about. Pure over JournalRow[]: BM25 (rankTexts, the store's tokenizer) of each row's
// text against the prompt; whole rows only, never cut; nothing when the top score is under RECALL_MIN_SCORE.
import { MMR_REDUNDANCY_WEIGHT, MMR_RELEVANCE_WEIGHT, RECALL_BUDGET_BYTES, RECALL_CLOSE_TAG, RECALL_MIN_SCORE, RECALL_OPEN_TAG, RECALL_OTHERS_LINE, RUN_SESSION_PREFIX } from "../contracts/constants.ts";
import type { JournalRow, UnitCandidate } from "../contracts/types.ts";
import { rankTexts } from "../store/fts.ts";
import { wordTokens } from "../store/words.ts";

export interface Recall {
  text: string; // "" = inject nothing
  seqs: number[]; // rows injected, seq ascending
  units?: string[]; // r3-ledger: line units injected, "sourceId:ord" (absent when none)
}

export function unitKey(u: UnitCandidate): string {
  return u.sourceId + ":" + u.ord;
}

/** One whole unit: "@label line N:" then the unit (ancestors + line), never cut. */
export function unitLine(u: UnitCandidate): string {
  return "@" + u.label + " line " + (u.ord + 1) + ":\n" + u.body;
}

function wordsOf(s: string): Set<string> {
  return new Set(wordTokens(s.toLowerCase()));
}

function overlap(a: Set<string>, b: Set<string>): number {
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return a.size + b.size - n === 0 ? 0 : n / (a.size + b.size - n);
}

/**
 * MMR (lambda 0.7) over ranked units: each step takes the unit with the best
 * 0.7 * score/top - 0.3 * max word overlap with the units already taken, whole units only, while it fits.
 */
export function pickUnits(cands: readonly UnitCandidate[], seen: ReadonlySet<string>, budget: number): UnitCandidate[] {
  const pool = cands.filter((u) => !seen.has(unitKey(u)) && u.score >= RECALL_MIN_SCORE);
  if (pool.length === 0) return [];
  const top = Math.max(...pool.map((u) => u.score));
  const words = pool.map((u) => wordsOf(u.body));
  const taken: number[] = [];
  const left = new Set(pool.map((_, i) => i));
  let used = 0;
  while (left.size > 0) {
    let best = -1;
    let bestVal = -Infinity;
    for (const i of left) {
      let sim = 0;
      for (const j of taken) sim = Math.max(sim, overlap(words[i] as Set<string>, words[j] as Set<string>));
      const val = MMR_RELEVANCE_WEIGHT * ((pool[i] as UnitCandidate).score / top) - MMR_REDUNDANCY_WEIGHT * sim;
      if (val > bestVal) { bestVal = val; best = i; }
    }
    left.delete(best);
    const cost = bytesOf(unitLine(pool[best] as UnitCandidate)) + 1;
    if (used + cost > budget) continue; // skip, a smaller unit may still fit
    used += cost;
    taken.push(best);
  }
  return taken.map((i) => pool[i] as UnitCandidate);
}

const NONE: Recall = { text: "", seqs: [] };

function bytesOf(s: string): number {
  return Buffer.byteLength(s, "utf8");
}

function partsOf(r: JournalRow): string[] {
  return [r.key ?? "", r.path ?? "", r.body].filter((t) => t !== "");
}

/** The row's searchable text: key, path and body, as stored. */
function textOf(r: JournalRow): string {
  return partsOf(r).join("\n");
}

/** textOf(r).length, without the join. */
function textLength(r: JournalRow): number {
  const parts = partsOf(r);
  let n = parts.length - 1;
  for (const p of parts) n += p.length;
  return n;
}

/**
 * D-1544-RECALL-RANK-1 (#1544): the text BM25 ranks for a row. A UTF-8 byte count is never under the UTF-16 length,
 * so a row longer than RECALL_BUDGET_BYTES never fits the block (its output comes back as line units); it is ranked
 * on its first RECALL_BUDGET_BYTES characters, built from the parts, so the cost follows the budget, not the body.
 * A row that can fit is ranked whole, as before. The stored row stays whole.
 */
function rankTextOf(r: JournalRow, length: number): string {
  if (length <= RECALL_BUDGET_BYTES) return textOf(r);
  return partsOf(r).map((p) => (p.length > RECALL_BUDGET_BYTES ? p.slice(0, RECALL_BUDGET_BYTES) : p)).join("\n").slice(0, RECALL_BUDGET_BYTES);
}

/** One whole row: "#seq kind tool: text". The text is never cut (a row that does not fit is skipped). */
export function recallLine(r: JournalRow): string {
  return "#" + r.seq + " " + otherLine(r);
}

/** D-1676-OTHER-SESSIONS-1: a row of another session, with no "#seq": ctx_resume gives a row of its own session only. */
function otherLine(r: JournalRow): string {
  return r.kind + (r.tool === null ? "" : " " + r.tool) + ": " + textOf(r);
}

/**
 * rows: candidates (any order); prompt: this turn's text; seen: seqs already injected in this session.
 * The current prompt's own row (kind "prompt", same body) is never a candidate.
 * units: the ranked line units, or a function that ranks them given the bytes the rows leave (D-1504-RECALL-ROOM-1).
 * sessionId: this session. Rows of other sessions stand last, under RECALL_OTHERS_LINE (#1676 D-1676-OTHER-SESSIONS-1):
 * in the form of this session's own prompts, an agent took another conversation's prompt for a request.
 */
export function pickRecall(rows: readonly JournalRow[], prompt: string, seen: ReadonlySet<number>, units: readonly UnitCandidate[] | ((room: number) => readonly UnitCandidate[]) = [], seenUnits: ReadonlySet<string> = new Set(), sessionId?: string): Recall {
  if (prompt.trim() === "") return NONE;
  const pool = rows.filter((r) => !seen.has(r.seq) && r.kind !== "cost" && !(r.kind === "prompt" && r.body === prompt) && partsOf(r).length > 0);
  const lengths = pool.map(textLength);
  const scores = pool.length === 0 ? [] : rankTexts(pool.map((r, i) => rankTextOf(r, lengths[i] as number)), prompt, "any");
  const order = pool
    .map((r, i) => ({ r, length: lengths[i] as number, score: scores[i] as number }))
    .filter((x) => x.score >= RECALL_MIN_SCORE)
    .sort((a, b) => b.score - a.score || b.r.seq - a.r.seq);

  let used = bytesOf(RECALL_OPEN_TAG) + 1 + bytesOf(RECALL_CLOSE_TAG);
  const taken: JournalRow[] = [];
  const others: JournalRow[] = [];
  for (const { r, length } of order) {
    if (length > RECALL_BUDGET_BYTES) continue; // never fits (see rankTextOf), so its line is never built
    // A server that knows no session id journals its ctx_* calls under RUN_SESSION_PREFIX: whose they are is unknown.
    const other = sessionId !== undefined && r.session_id !== sessionId && !r.session_id.startsWith(RUN_SESSION_PREFIX);
    const cost = other
      ? bytesOf(otherLine(r)) + 1 + (others.length === 0 ? bytesOf(RECALL_OTHERS_LINE) + 1 : 0)
      : bytesOf(recallLine(r)) + 1;
    if (used + cost > RECALL_BUDGET_BYTES) continue; // skip, a smaller row may still fit
    used += cost;
    (other ? others : taken).push(r);
  }
  // r3-ledger: the rest of the budget goes to line units of large outputs (a row over budget is skipped above).
  // D-1504-RECALL-ROOM-1 (#1504): the rows are picked first, so the unit ranking knows the bytes it may fill.
  const room = RECALL_BUDGET_BYTES - used;
  const picked = pickUnits(typeof units === "function" ? units(room) : units, seenUnits, room);
  if (taken.length === 0 && others.length === 0 && picked.length === 0) return NONE;
  const bySeq = (a: JournalRow, b: JournalRow): number => a.seq - b.seq;
  taken.sort(bySeq);
  others.sort(bySeq);
  const lines = [...taken.map(recallLine), ...picked.map(unitLine), ...(others.length > 0 ? [RECALL_OTHERS_LINE, ...others.map(otherLine)] : [])];
  return { text: [RECALL_OPEN_TAG, ...lines, RECALL_CLOSE_TAG].join("\n"), seqs: [...taken, ...others].sort(bySeq).map((r) => r.seq), ...(picked.length > 0 ? { units: picked.map(unitKey) } : {}) };
}
