// D-1372-ORDERED-READ-1 (#1372) and D-1466-TWIN-READ-1 (#1466): the in-order read of one stored source, shared by the
// ctx_search ordered read and the search.mjs twin with blank terms. The pages put together are the source text.
import type { DbHandle } from "../contracts/types.ts";
import { joinChunks } from "../index/layout.ts";
import { sourceChunkRows, sourceLayout } from "./fts.ts";

const ORDERED_LINE_BACK = 512; // a page ends after its last newline when one is this close to the cut

/** The stored text of a source: its chunks in order, with the line ends the chunker left out (index/layout.ts,
 * D-1651-LAYOUT-1). */
export function sourceText(db: DbHandle, id: number): string {
  return joinChunks(sourceChunkRows(db.raw, id).map((r) => r.body), sourceLayout(db, id)); // D-1572-CHUNK-SPAN-1
}

/** The first byte of a page asked at `offset`: on a code-point start, at most the source size. */
export function pageStart(buf: Buffer, offset: number): number {
  let start = Math.min(offset, buf.length);
  while (start < buf.length && (buf[start] & 0xc0) === 0x80) start++;
  return start;
}

/** The end of the page from `start`: the whole rest when the head line, a newline and the rest fit `cap`; else a cut
 * that leaves room for a newline and the More line, on a code-point start, after the last newline when one is
 * ORDERED_LINE_BACK close. `head` and `more` are the line sizes for the whole rest (the largest numbers). */
export function pageEnd(buf: Buffer, start: number, cap: number, head: number, more: number): number {
  const total = buf.length;
  if (head + 1 + (total - start) <= cap) return total;
  let end = start + cap - head - 1 - more - 1;
  while (end > start && (buf[end] & 0xc0) === 0x80) end--;
  const nl = buf.lastIndexOf(0x0a, end - 1);
  if (nl >= start && nl + 1 > end - ORDERED_LINE_BACK) end = nl + 1;
  return end;
}
