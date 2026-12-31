// #1651 D-1651-LAYOUT-1: what the chunks of a text leave out. Chunks are spans of the text with "\n" line ends (chunk.ts), and
// the line ends between two of them are in neither, so the ordered read put one blank line back for every gap. A text that
// differs from that keeps a short record next to its source: the line ends before, between and after the chunks, which
// lines end in CR LF, and a leading BOM. A text the default gives back (a last line end aside) keeps none.
import { MAX_CHUNK_BYTES } from "../contracts/constants.ts";

const BOM = "\ufeff";

// g: line ends before the first chunk, between chunks, after the last, as [n, times, n, times, ...].
// c: lines that end in LF, then CR LF, then LF, ... in turn. b: 1 with a BOM.
interface Layout { g: number[]; c?: number[]; b?: 1 }

/** The line ends the ordered read puts after a chunk when nothing is recorded: none after a line end or a full-size cut of a
 *  long line, else one blank line. */
function defaultGap(body: string): number {
  return body.endsWith("\n") || Buffer.byteLength(body, "utf8") >= MAX_CHUNK_BYTES - 3 ? 0 : 2;
}

function addRun(runs: number[], n: number): void {
  if (runs.length > 0 && runs[runs.length - 2] === n) runs[runs.length - 1] += 1;
  else runs.push(n, 1);
}

/** The record of `text`, or undefined when its chunks give it back without one, or are not plain spans of it (HTML blocks,
 *  a code fence split into pieces). */
export function layoutOf(text: string, chunks: ReadonlyArray<{ text: string }>): string | undefined {
  if (chunks.length === 0) return undefined;
  const bom = text.startsWith(BOM);
  const cr = text.includes("\r\n");
  const src = (cr ? text.split("\r\n").join("\n") : text).slice(bom ? 1 : 0);
  const g: number[] = [];
  let same = !bom && !cr;
  let pos = 0;
  const gap = (body: string | undefined, want: number): boolean => {
    let n = 0;
    if (body === undefined || !src.startsWith(body, pos)) while (src.charCodeAt(pos + n) === 10) n += 1;
    pos += n;
    addRun(g, n);
    if (n !== want && !(body === undefined && n === 1)) same = false; // a lone last line end stays out
    return body === undefined ? pos === src.length : src.startsWith(body, pos);
  };
  for (let i = 0; i < chunks.length; i++) {
    if (!gap(chunks[i].text, i === 0 ? 0 : defaultGap(chunks[i - 1].text))) return undefined;
    pos += chunks[i].text.length;
  }
  if (!gap(undefined, 0)) return undefined;
  if (same) return undefined;
  const out: Layout = { g };
  if (cr) out.c = lineEnds(text);
  if (bom) out.b = 1;
  return JSON.stringify(out);
}

function lineEnds(text: string): number[] {
  const runs = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) {
    const crlf = i > 0 && text.charCodeAt(i - 1) === 13 ? 1 : 0;
    if ((runs.length - 1) % 2 !== crlf) runs.push(0);
    runs[runs.length - 1] += 1;
  }
  return runs;
}

/** The text of a source from its chunk bodies and its record (null: none). */
export function joinChunks(bodies: readonly string[], record: string | null): string {
  const layout = record === null ? null : parse(record, bodies.length + 1);
  if (layout === null) return bodies.map((b, i) => (i + 1 < bodies.length ? b + "\n".repeat(defaultGap(b)) : b)).join("");
  const parts: string[] = [];
  let at = 0;
  for (let k = 0; k < layout.g.length; k += 2) {
    const gap = "\n".repeat(layout.g[k]);
    for (let n = layout.g[k + 1]; n > 0; n--) {
      parts.push(gap);
      if (at < bodies.length) parts.push(bodies[at++]);
    }
  }
  const text = parts.join("");
  return (layout.b === 1 ? BOM : "") + (layout.c === undefined ? text : withCr(text, layout.c));
}

function withCr(text: string, runs: readonly number[]): string {
  const parts: string[] = [];
  let from = 0;
  runs.forEach((count, k) => {
    let to = from;
    for (let n = count; n > 0; n--) to = text.indexOf("\n", to) + 1;
    const span = text.slice(from, to);
    parts.push(k % 2 === 1 ? span.split("\n").join("\r\n") : span);
    from = to;
  });
  parts.push(text.slice(from));
  return parts.join("");
}

// A record counts only when it covers every chunk: a source still being written has fewer.
function parse(record: string, gaps: number): Layout | null {
  try {
    const v = JSON.parse(record) as Layout;
    let n = 0;
    for (let k = 1; k < v.g.length; k += 2) n += v.g[k];
    return n === gaps ? v : null;
  } catch {
    return null;
  }
}
