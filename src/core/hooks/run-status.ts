// D-1661-OMP-STATUS-1 (#1661): the state of a shell run (output incomplete, job still running) in a replace preview.
import type { RunStatus } from "../contracts/types.ts";

/**
 * `preview` with the state line above its pointer, in no more bytes than `preview`. `lines` are the output lines it shows.
 * The bytes come from what the model can do without: a digest's count line, a repeated or blank line, then the words of the
 * pointer (`pointers`, longest first). No output line goes. A preview that shows the host's own notice stays as it is, and so
 * does one where even the shortest pointer frees too little.
 */
export function withStatus(preview: string, lines: string, status: RunStatus, pointers: readonly string[]): string {
  if (status.seen.some((words) => preview.includes(words))) return preview;
  const max = Buffer.byteLength(preview);
  const head = [...new Set(lines.split("\n"))].filter((l) => l.trim() !== "").concat(status.line).join("\n") + "\n";
  const pointer = pointers.find((p) => Buffer.byteLength(head + p) <= max);
  return pointer === undefined ? preview : head + pointer;
}
