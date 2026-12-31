// #1650 D-1650-STDERR-OK-1: the stderr of a command that exits 0, for ctx_execute and run.mjs. It was dropped with no line
// and no way back (NO-LOSSY-CUT). Short text comes back in the reply; longer text is stored and one line names the read.
import { STDERR_INLINE_MAX_BYTES, STDERR_LABEL_SUFFIX, STDERR_PREFIX } from "../contracts/constants.ts";
import { CtxError } from "../contracts/errors.ts";
import type { DbHandle, ProjectContext } from "../contracts/types.ts";
import { indexText } from "./text.ts";

/** The reply line when it needs no store: "" for blank stderr, the text itself when short; null = store it (stderrLine). */
export function shortStderr(stderr: Buffer): string | null {
  if (stderr.length === 0) return "";
  if (stderr.length > STDERR_INLINE_MAX_BYTES * 2) return null; // no decode of a long text only to measure it
  const text = stderr.toString("utf8").trim();
  if (text === "") return "";
  return Buffer.byteLength(text, "utf8") <= STDERR_INLINE_MAX_BYTES ? STDERR_PREFIX + text : null;
}

/** Store the stderr as its own source and return its line; `readOf` is the call that reads that source in order. */
export function stderrLine(db: DbHandle, project: ProjectContext, sessionId: string, label: string, stderr: Buffer, readOf: (sourceId: number) => string): string {
  const { sourceId } = indexText(db, project, sessionId, label + STDERR_LABEL_SUFFIX, stderr.toString("utf8"), "text");
  return sizeLine(stderr) + readOf(sourceId);
}

/** The line when the store failed: the command succeeded, so its reply stays and only this line says what is missing. */
export function stderrNotStored(stderr: Buffer, err: unknown): string {
  return sizeLine(stderr) + "not stored. " + (err instanceof CtxError ? err.toLine() : err instanceof Error ? err.message : String(err));
}

function sizeLine(stderr: Buffer): string {
  return "stderr, " + stderr.length + " B: ";
}

/** The reply with the line as its last line; the text before it keeps its bytes. */
export function withStderr(text: string, line: string): string {
  if (line === "") return text;
  return text + (text === "" || text.endsWith("\n") ? "" : "\n") + line;
}
