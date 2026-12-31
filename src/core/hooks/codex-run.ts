// D-1666-CODEX-REPLACE-1 (#1666): what Codex wrote to its transcript about one shell call, read when that call's PostToolUse
// hook runs. The hook payload has neither the exit code nor who made the call; the transcript has both.
// D-CI-PERF-3: node:fs through getBuiltinModule; a static ESM import of node:fs also loads fs/promises, readline and streams.
const { closeSync, fstatSync, openSync, readSync } = process.getBuiltinModule("node:fs") as typeof import("node:fs");

const TAIL_BYTES = 1024 * 1024; // the call and its result are the newest lines; a result line holds up to 64 KB of output

/**
 * The exit code of shell call `callId` when the model itself made that call and it is done, else undefined. A Code Mode
 * script's call has no `function_call` line of its own: its result goes to the script, so it must stay as it is.
 * A transcript that cannot be read, or that has another shape, gives undefined: the output then stays whole.
 */
export function modelRunExit(transcript: string, callId: string): number | undefined {
  let tail: string;
  try {
    tail = readTail(transcript);
  } catch {
    return undefined;
  }
  const id = JSON.stringify(callId);
  let byModel = false;
  let exit: number | undefined;
  for (const line of tail.split("\n")) {
    if (!line.includes(id)) continue;
    const p = payloadOf(line);
    if (p === undefined) continue;
    if (p.type === "function_call" && p.call_id === callId) byModel = true;
    const item = p.type === "item_completed" ? (p.item as Record<string, unknown> | null | undefined) : undefined;
    if (item?.type === "CommandExecution" && item.id === callId && typeof item.exit_code === "number") exit = item.exit_code;
  }
  return byModel ? exit : undefined;
}

function payloadOf(line: string): Record<string, unknown> | undefined {
  try {
    const p = (JSON.parse(line) as { payload?: unknown } | null)?.payload;
    return typeof p === "object" && p !== null ? (p as Record<string, unknown>) : undefined;
  } catch {
    return undefined; // the first line of the tail is cut
  }
}

function readTail(file: string): string {
  const fd = openSync(file, "r");
  try {
    const size = fstatSync(fd).size;
    const buf = Buffer.alloc(Math.min(size, TAIL_BYTES));
    return buf.toString("utf8", 0, readSync(fd, buf, 0, buf.length, size - buf.length));
  } finally {
    closeSync(fd);
  }
}

// Codex's own first line on an output that it cut: "Warning: ... (original token count: N)".
const NOTICE_START = "Warning: ";
const NOTICE_MARK = "(original token count: ";

/** The lines a replaced output keeps on top: the exit code as Codex words it, and Codex's own notice that it cut the output. */
export function codexRunHead(exit: number, text: string): string {
  const first = text.startsWith(NOTICE_START) ? text.slice(0, text.indexOf("\n") + 1) : "";
  return `Process exited with code ${exit}\n${first.includes(NOTICE_MARK) ? first : ""}`;
}
