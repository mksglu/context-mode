// D-1372-ORDERED-READ-1 (#1372) and D-1466-TWIN-READ-1 (#1466): the in-order read of one stored source, shared by the
// ctx_search ordered read and the search.mjs twin with blank terms. The pages put together are the source text.
import { MAX_CHUNK_BYTES } from "../contracts/constants.ts";
import type { DbHandle } from "../contracts/types.ts";

const ORDERED_LINE_BACK = 512; // a page ends after its last newline when one is this close to the cut

function bytes(s: string): number {
  return Buffer.byteLength(s, "utf8");
}

/** The stored text of a source: chunks are spans of it, so they join with nothing, except after a block end (a chunk
 * that is neither line-ended nor a full-size cut of a long line), where the chunker dropped the blank-line gap; that
 * gap comes back as one blank line. */
export function sourceText(db: DbHandle, id: number): string {
  const rows = db.raw.prepare("SELECT body FROM chunks WHERE source_id = ? ORDER BY CAST(ord AS INTEGER)").all(id) as unknown as Array<{ body: string }>;
  const parts: string[] = [];
  for (let i = 0; i < rows.length; i++) {
    const body = rows[i].body;
    parts.push(body);
    if (i + 1 < rows.length && !body.endsWith("\n") && bytes(body) < MAX_CHUNK_BYTES - 3) parts.push("\n\n");
  }
  return parts.join("");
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
