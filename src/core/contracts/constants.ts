// impl/01 §3, impl/00 §3.2, TECH-SPEC §11, DECISIONS-r9. Every constant lives here; no other module writes these literals.
import type { AgentId } from "./agents.js";
import { constants as BUFFER_LIMITS } from "node:buffer";

export const SERVER_KEY = "context-mode"; // TECH-SPEC §3.8 rule 3
export const TOOL_ORDER = Object.freeze(["ctx_execute","ctx_batch","ctx_index","ctx_search","ctx_resume","ctx_stats","ctx_doctor","ctx_upgrade","ctx_purge"] as const); // PRD §8, Q3b
/** D-HL-NAMES-1: a fixed hook text with each own tool name as the host calls it (prefix + name), by split/join. */
export function prefixToolNames(text: string, prefix: string): string {
  if (prefix === "") return text;
  let out = text;
  for (const name of TOOL_ORDER) out = out.split(name).join(prefix + name);
  return out;
}

// Byte caps
export const OUTPUT_CAP = 16384; // Q2, ADR-0008, ADR-0016: one cap for replies, replace path and Read deny threshold
// D-EXEC-PREVIEW-1: a ctx_execute reply for output that does not fit OUTPUT_CAP is a preview of at most this many bytes;
// the whole output is indexed and the reply ends with the ctx_search call that reaches the rest.
export const EXEC_PREVIEW_BYTES = 4096;
// #1650 D-1650-STDERR-OK-1: stderr at exit 0 up to this many bytes comes back in the reply: no longer than the line that would name it.
export const STDERR_INLINE_MAX_BYTES = 48;
export const LAYOUT_META_PREFIX = "layout:"; // D-1651-LAYOUT-1: + sources.id
export const STDERR_LABEL_SUFFIX = " (stderr)"; // the label of a stored stderr
export const STDERR_PREFIX = "stderr: "; // in front of stderr text in a reply
export const STATE_BUDGET = 2048; // ADR-0009 §4
export const RESUME_CAP = 2048; // ADR-0009, GP6
export const REPORT_CAP = 4096; // ADR-0014
export const POINTER_MIN = 640; // ADR-0009 §4
export const STATE_CLOSE_TAG = "</context_mode_state>"; // impl/06 §3 block close line
export const INDEX_WRITE_CHUNK = 1048576; // PRD §4
export const SYNC_INDEX_MAX_BYTES = 65536; // DECISIONS-r9 F1
// D-M7-SV-1: the PostToolUse replace path has its own sizes, separate from OUTPUT_CAP (which stays the cap for
// replies and the Read deny threshold). A result over REPLACE_TRIGGER_BYTES is indexed whole and the model gets
// whole BM25-selected chunks of at most REPLACE_CHUNK_BYTES each, within REPLACE_RETURN_BYTES, plus the more line.
// D-REPLACE-TRIGGER-CONST-1 (amends D-R48-TRIGGER-1): a constant; no env, flag or setting changes it. Bench
// (bench/replay.mjs, 602 files, 28,390 calls, 37.9 MB): 4096 saves 41.99%, 6144 saves 30.89%, 8192 saves 23.34%.
// A stored output reads back whole through ctx_search. REPLACE_TRIGGER_ENV is the retired env name: doctor reads it
// only to tell the user it is no longer read (D-REPLACE-TRIGGER-CONST-1); nothing else reads it.
export const REPLACE_TRIGGER_BYTES = 4096;
export const REPLACE_TRIGGER_ENV = "CTX_REPLACE_TRIGGER_BYTES";
// D-R41-READ-OFFSET-1 (#1314): a read-like tool (canonical name) called with a range key is the user's own window:
// PostToolUse lets it through whole. Claude Code, Pi, Gemini: offset/limit; VS Code read_file and Copilot view map to them.
export const RANGE_READ_TOOLS = Object.freeze(["Read", "view"]);
export const READ_RANGE_KEYS = Object.freeze(["offset", "limit", "view_range"]);
// D-1404-SKILL-LOAD-1 (#1404): a skill-load tool (canonical name) returns a skill's instructions, which the model must
// read whole: PostToolUse lets it through. Claude Code calls it Skill (its PostToolUse matcher leaves it out); OpenCode's
// native `skill` maps to it. Every other tool output over the trigger keeps the replace.
export const SKILL_LOAD_TOOLS = Object.freeze(["Skill"]);
export const REPLACE_RETURN_BYTES = 96; // D-M7-SV-3: was 512 (D-M7-SV-2), 1024 before; sweeps in DEVIATIONS
// D-M2-JSON-1: a parser-found shape digest (schema, counts, whole rows) has its own budget, independent of the handle line.
export const SHAPE_RETURN_BYTES = 256;
export const REPLACE_CHUNK_BYTES = 48; // D-M7-SV-3: was 256; two whole chunks fit in the return budget
// D-CR3-HANDLE-1: the last line of every replacement (it replaces the more line and the D-CR2-HANDLE-1 line).
// One short line: the exact call over the stored source by its short id, then the full size.
// D-R4-HANDLE-LABEL-1: no label text; the short id is the only name the line carries.
// D-HL-NAMES-1: the tool name carries the host's toolNamePrefix; the intent is never rewritten.
// D-HA-GEMINI-HINT-1: `asked` (prompt words the output holds) is a second query; the intent query stays as is.
// D-1439-ORDERED-HANDLE-1 (#1439, ADR-0027 FR2): the line also names the ordered read (D-1372-ORDERED-READ-1): the same
// call with queries:[""] gives the output back from byte 0 in order (a responseId at its head, a quote). Only the
// changed argument is named and "searches the whole output" goes (the call says it), so the line keeps its byte length:
// the selection and the stub size stay the same, byte for byte.
// D-1454-CUT-CUE-1 (#1454, ADR-0027 line 83): the line opens with "Cut, N B: " so the caller knows the lines above are
// a part of an N B output, not all of it. The size moves to the head and " is" and the last "." go, so the line keeps
// its byte length: the stub size stays the same, byte for byte.
// D-1474-CALL-VERB-1 (#1474, ADR-0027 FR2 and line 83): small models (pi, local) act on a plain order. "Cut, N B." is
// its own sentence, "Call" comes right before the call, and the ordered read is a note in brackets after it,
// now ([""] for all): the same call with queries:[""]. The line ends on the call, not on a fragment, and it is 2 B
// shorter than the D-1454-CUT-CUE-1 line: the stub size stays the same or gets smaller.
// D-1667-ALL-NOTE-1 (#1667): the note is ([""] for all): "in order" said how, not what, and read like a broken text. The
// ctx_search description says that [""] reads the source whole, in order. 1 B shorter.
// D-1553-LONG-INTENT-1 (#1553): an intent over ECHO_MAX_BYTES is not echoed (D-NO-LOSSY-CUT-2, as the search.mjs twin):
// the call is the ordered read, queries:[""] (with the asked words when there are some). The more line the selection is
// budgeted against names such an intent as "...", so an echoed intent took the whole budget and left no output line.
export function REPLACE_HANDLE_LINE(intent: string, handle: string, bytes: number, prefix = "", asked = ""): string {
  const named = Buffer.byteLength(intent, "utf8") > ECHO_MAX_BYTES ? [] : [intent];
  const queries = asked === "" ? named : [...named, asked];
  return "Cut, " + bytes + " B. " + searchCall(queries, handle, prefix) + (queries.length === 0 ? " (in order)" : " ([\"\"] for all)");
}
function searchCall(queries: readonly string[], handle: string, prefix: string): string {
  return "Call " + prefix + "ctx_search({queries:[" + (queries.length === 0 ? [""] : queries).map((q) => JSON.stringify(q)).join(",") + "], source:" + JSON.stringify(handle) + "})";
}
// D-1661-OMP-STATUS-1 (#1661): the handle line in shorter and shorter forms, for a preview that needs bytes for a state line:
// first with no "in order" note (the ctx_search description names queries:[""] itself, D-1372-ORDERED-READ-1), then the
// prompt words alone, then the ordered read alone, last with no byte count.
export function SHORT_HANDLE_LINES(intent: string, handle: string, bytes: number, prefix = "", asked = ""): string[] {
  const words = asked === "" ? [] : [asked];
  const all = Buffer.byteLength(intent, "utf8") > ECHO_MAX_BYTES ? words : [intent, ...words];
  return [...[all, words, []].map((q) => "Cut, " + bytes + " B. " + searchCall(q, handle, prefix)), "Cut. " + searchCall([], handle, prefix)];
}
// D-1661-OMP-STATUS-1: the state lines of a replaced omp bash output. Plain words, as the ctx_batch exit lines (D-1604-BATCH-EXITS-1).
export const OUTPUT_INCOMPLETE_LINE = "output incomplete";
export function JOB_RUNNING_LINE(jobId: string): string {
  return "running: job " + jobId;
}
// D-1480-STUB-READ-1 (#1480, ADR-0027 FR2 and line 83): the handle line of a whole Read (RANGE_READ_TOOLS; a ranged Read
// passes whole). It says the file is stored whole and names the ordered read as the one call: queries:[""] gives the
// file back in order (D-1372-ORDERED-READ-1). The path is not a query: it holds no word of the file, so it ranked
// nothing, and JSON doubled every Windows backslash. Prompt words the file holds (D-HA-GEMINI-HINT-1) take the query,
// with the ordered read as the note in brackets (D-1474-CALL-VERB-1). The selection keeps the budget of the path-query
// line (dispatch), so the shown lines stay the same; the line is shorter than that line once the path is 9 B or more.
// D-1526-READ-LINES-1 (#1526, ADR-0027 D2): the line names the file's line count, so the agent knows the shown lines are a
// part of it: the ordered read gives all N lines. The count takes the place of the byte count and "in order", so the line
// is never longer than the D-1480-STUB-READ-1 line (N has no more digits than the byte count).
export function REPLACE_READ_LINE(handle: string, lines: number, prefix = "", asked = ""): string {
  const call = prefix + "ctx_search({queries:[" + JSON.stringify(asked) + "], source:" + JSON.stringify(handle) + "})";
  const all = "all " + lines + (lines === 1 ? " line" : " lines");
  return "Cut, stored whole. Call " + call + (asked === "" ? " (" + all + ")" : " ([\"\"]: " + all + ")");
}
// #1684 D-1684-OMP-READ-PART-1: the line of a whole Read the host cut itself (omp tools/read.ts: details.truncation). The
// stored text is the reply, a part of the file, so the line drops "stored whole" and "all N lines" and names the part:
// "Cut. Call ctx_search(...) (lines 1-440 of 880)". It is always shorter than the REPLACE_READ_LINE it replaces (10 + 13
// characters and three numbers against 24 + 12 and one), so the selection and the stub bound stay as they are.
export function REPLACE_READ_PART_LINE(handle: string, part: { total: number; shown: number; start?: number; end?: number }, prefix = "", asked = ""): string {
  const call = prefix + "ctx_search({queries:[" + JSON.stringify(asked) + "], source:" + JSON.stringify(handle) + "})";
  const shown = part.start !== undefined && part.end !== undefined ? "lines " + part.start + "-" + part.end + " of " + part.total
    : part.shown + " of " + part.total + " lines";
  return "Cut. Call " + call + (asked === "" ? " (" + shown + ")" : " ([\"\"]: " + shown + ")");
}
// D-CC-POINTER-1 (#1342, ADR-0016 line 16): the handle line of a subagent replace in case B or C. It names no ctx
// tool (the subagent cannot call one). It states the size and the short id; it names Read with offset and limit
// only when the subagent has Read and the call was a read.
export function SUBAGENT_HANDLE_LINE(handle: string, bytes: number, read: boolean): string {
  return "The full output (" + bytes + " B) is stored as " + handle + "; above is the best-matching part."
    + (read ? " Read the file with offset and limit for other lines." : "");
}
// D-CC-POINTER-2 (#1358, #1342): the MCP-free twin of the search call, for a caller with a shell on the claude-code
// row. search.mjs takes the short id and the project dir, so it works from any cwd and with no MCP server.
// D-CC-POINTER-5: every word is a POSIX single-quoted word, so the shell runs no $( ), backtick or $VAR in it.
export function SEARCH_TWIN_LINE(searchPath: string, handle: string, terms: string, projectDir: string): string {
  return " Or run: " + SEARCH_TWIN_CALL(searchPath, handle, terms, projectDir);
}
// D-1466-TWIN-READ-1 (#1466): the twin call itself; with terms '' it reads the output in order, and a fifth word is the
// byte offset of the next page (the search.mjs More: line).
export function SEARCH_TWIN_CALL(searchPath: string, handle: string, terms: string, projectDir: string): string {
  return "node " + shellWord(searchPath) + " " + handle + " " + shellWord(terms) + " " + shellWord(projectDir);
}
// D-CC-POINTER-6 (#1406): Claude Code kept the whole output in this file (D-M2-SHAPE-2) and the replace drops the host's
// persistedOutputPath field, so the pointer names the file. A Read with offset and limit passes whole
// (D-R41-READ-OFFSET-1), so the caller pages through the output in order.
export function PERSISTED_FILE_LINE(file: string): string {
  return " The whole output is also in " + JSON.stringify(file) + "; Read it with offset and limit.";
}
// D-CC-POINTER-5: one POSIX shell word. Inside single quotes sh, bash and Git Bash expand nothing; a ' closes the
// quote, adds an escaped ', and opens it again.
export function shellWord(s: string): string {
  return "'" + s.split("'").join("'\\''") + "'";
}
export const HANDLE_PROMPT_WORDS = 3; // D-HA-GEMINI-HINT-1: prompt words the handle-line query may add
export const MAX_CHUNK_BYTES = 4096; // DECISIONS-r9 §C
export const SEARCH_PAGE_SIZE = 20; // ADR-0009 §8.1 rule 3; DECISIONS-r9 M15
// D-UNIFIED-MEMORY-1, D-MEMORY-SOURCE-1: the prefix a memory file's label carries in a reply ("memory AGENTS.md #0").
export const MEMORY_LABEL_PREFIX = "memory ";
export const SEARCH_REPLY_HITS = 5; // D-SEARCH-REPLY-1: hits in one ctx_search relevance reply; `More:` pages the rest (SEARCH_PAGE_SIZE stays the decision-list page)
export const SNIPPET_MAX_BYTES = 800; // DECISIONS-r9 M21: under floor(OUTPUT_CAP / SEARCH_PAGE_SIZE) = 819
export const SNIPPET_CODE_MAX_BYTES = 2048; // D-SEARCH-7: a whole fenced block up to this; 7 fit one OUTPUT_CAP reply
export const READ_MAX_LINES = 200; // DECISIONS-r8: hint text only, never enforced (READ_HINT_BYTES retired)

// Prompt surface (chars)
export const INSTRUCTIONS_CAP = 2048; // Q5
export const DESCRIPTION_CAP = 1024; // Q5
export const SURFACE_CAP = 8000; // Q5, Q13

// Compaction scoring (ADR-0009, DECISIONS-r6 D1, DECISIONS-r9 §C)
export const MAX_CANDIDATES = 85; // per section, ADR-0009 §3
export const MAX_CANDIDATES_TOTAL = 340; // ADR-0009 §4
// DECISIONS-r11 (A): decision rows score (700: under an open error, over a prompt); they were never candidates before.
export const WEIGHT: Readonly<Record<"toolerr" | "decision" | "prompt" | "edit" | "index", number>> = Object.freeze({ toolerr: 900, decision: 700, prompt: 500, edit: 400, index: 200 });
export const DECAY_HALF_LIFE_TURNS = 4;
export const RATIO_SECTION_DECAY = 0.7;
// r3-ledger pickUnits (recall.ts): MMR picks by relevance (0.7) minus redundancy (0.3), lambda 0.7.
export const MMR_RELEVANCE_WEIGHT = 0.7;
export const MMR_REDUNDANCY_WEIGHT = 0.3;
// DECAY_X1000[age] = round(1000 * (0.25 + 0.75 * 2^(-age / DECAY_HALF_LIFE_TURNS))), ages 0..127.
// DECISIONS-r9 M6 (later than impl/01 A-C1 "0-64, computed at load") wins: a literal, checked-in 128-entry
// integer table; the unit test recomputes the formula; callers clamp age > 127 to entry 127.
export const DECAY_X1000: readonly number[] = Object.freeze([
  1000,881,780,696,625,565,515,473,438,408,383,361,344,329,316,306,
  297,289,283,278,273,270,267,264,262,260,258,257,256,255,254,253,
  253,252,252,252,251,251,251,251,251,251,251,250,250,250,250,250,
  250,250,250,250,250,250,250,250,250,250,250,250,250,250,250,250,
  250,250,250,250,250,250,250,250,250,250,250,250,250,250,250,250,
  250,250,250,250,250,250,250,250,250,250,250,250,250,250,250,250,
  250,250,250,250,250,250,250,250,250,250,250,250,250,250,250,250,
  250,250,250,250,250,250,250,250,250,250,250,250,250,250,250,250,
]);
export const COMPACT_POINTER_LINE = 'context-mode: earlier work of this session is in ctx_resume (state block) and ctx_search(scope:"session", sort:"timeline").'; // DECISIONS-r6 D6; byte-stable
export const RRF_K = 60; // ADR-0009 §8.3/§9, DECISIONS-r7 R1, DECISIONS-r9 M20
export const SEARCH_P95_MS = 30; // ADR-0009 §9, DECISIONS-r7 R5
// D-CR3-HANDLE-1: a source handle is SOURCE_ID_PREFIX plus at most this many base-36 digits (parseSourceHandle).
export const SOURCE_HANDLE_MAX_DIGITS = 10;

// Time budgets (ms)
export const EXEC_TIMEOUT_MS = 600000; // S-TIMEOUT, Q8: the default, and the bound of a whole ctx_batch
// #1669 D-1669-EXEC-CEILING-1: the most a caller's own ctx_execute timeoutMs may be. It is the longest delay a Node timer
// takes (2^31 - 1 ms); one more and setTimeout fires after 1 ms. An engine fact, not a tunable.
export const EXEC_TIMEOUT_MAX_MS = 2147483647;
// #1611 D-1611-COLLECT-BOUND-1: the most output (stdout + stderr) one runProcess call keeps. It is V8's longest string
// (buffer.constants.MAX_STRING_LENGTH: 536870888 on 64-bit Node 24, less on 32-bit): past it no output can be decoded,
// indexed or searched, so a call that held it all failed at toString anyway. An engine fact, not a tunable.
export const COLLECT_MAX_BYTES: number = BUFFER_LIMITS.MAX_STRING_LENGTH;
export const KILL_GRACE_MS = 1000; // GP4
// D-1337-EXIT-SETTLE-1 (#1337): after the child exits, runProcess waits this long for the pipes to end; each data chunk restarts it.
export const PIPE_EOF_GRACE_MS = 250;
// D-1337-EXIT-SETTLE-1: the most time the pipe drain may take after exit, so a survivor that keeps writing cannot hold the call.
export const PIPE_DRAIN_MAX_MS = 2000;
export const DB_TIMEOUT_MS = 5000; // ADR-0002, PRD §4
// #1614 D-1614-JOURNAL-WAIT-1: how long a tool reply waits for its own journal row. A healthy writer commits or fails
// within DB_TIMEOUT_MS (SQLite's busy wait, plus its thread start on the first row); past twice that it is stuck, so the
// reply goes out and the row lands when the writer comes back.
export const JOURNAL_REPLY_WAIT_MS = 2 * DB_TIMEOUT_MS;
// D-1401-SPOOL-1 (#1401): a hook process waits at most this long for the write lock, then puts the write in the
// project spool. The host kills a hook at HOOK_TIMEOUT_MS, so a hook never waits DB_TIMEOUT_MS.
export const HOOK_BUSY_MS = 250;
// D-1457-AFTER-REPLY-1 (#1457): the wait after a ctx_* reply before the deferred index step starts, so the PostToolUse hook
// of the same call writes first; and how many times the step's BEGIN IMMEDIATE waits DB_TIMEOUT_MS on a busy lock before
// it leaves the step to the next reply.
export const DEFERRED_STEP_DELAY_MS = 1000;
export const DEFERRED_STEP_TRIES = 3;
export const HOOK_SPOOL_DIR = "pending"; // D-1401-SPOOL-1: <projectDir>/pending, one JSON file per waiting write
// D-1401-SPOOL-1: a claimed spool file older than this has no live drainer (the host killed it); another hook takes it.
export const SPOOL_CLAIM_STALE_MS = 30000;
// D-SPOOL-LIVE-CLAIM-1: a claim whose hook is alive stays with it up to this age; older, the pid is reused or the process
// is frozen, and another hook takes it (a hook run lasts seconds; its pieces land only on the progress row it wrote).
export const SPOOL_CLAIM_ABANDONED_MS = 10 * 60 * 1000;
// D-1401-SPOOL-1: the most time one hook spends writing spool files into the store; the rest waits for the next hook.
// D-1536-HOOK-RUN-1: counted from the hook run's start, and one run always applies one piece.
export const SPOOL_DRAIN_MS = 1000;
// D-1536-SPOOL-PIECE-TIME-1: the most bytes one piece of a large spooled output writes (one transaction). A run writes
// one piece even past its drain time, so this is the most work a late run does: an eighth of INDEX_WRITE_CHUNK.
export const SPOOL_PIECE_BYTES = INDEX_WRITE_CHUNK / 8;
// D-1536-SPOOL-PIECES-1: meta key + spool file name: a large spooled output's source id and how much of it landed.
export const SPOOL_DONE_META_PREFIX = "spool_done:";
// D-1623-HOOK-NO-CKPT-1 (#1623): a hook process that is the store's last connection checkpoints the WAL when it closes at
// exit, inside the host's hook limit. Over this many bytes to copy it exits without that close, and the next open (a
// server, ADR-0002 Q6) replays the WAL; a checkpoint of this much took about 0.1 s on the loaded #1623 repro machine.
export const HOOK_EXIT_WAL_MAX_BYTES = 64 * 1024 * 1024;
export const DB_WAL_SUFFIX = "-wal"; // impl/02 §6.1 step 4, DEVIATIONS D-M1-T5-1: WAL sibling of context.db
export const DB_SHM_SUFFIX = "-shm"; // impl/02 §6.1 step 4, DEVIATIONS D-M1-T5-1: shared-memory sibling of context.db
export const DB_REWRITE_SUFFIX = ".vacuum"; // #1424 D-1424-UPKEEP-1: there while an old store gets its one VACUUM; removed = stop it
export const DB_TMP_SUFFIX = ".tmp"; // DEVIATIONS D-M2-CI-3: private build name of a new context.db before linkSync publishes it
// DEVIATIONS D-1385-NOLINK-1: link() codes that mean "this file system has no hard links" (Android f2fs, some FUSE/SMB mounts).
export const DB_LINK_DENIED_CODES: readonly string[] = ["EACCES", "EPERM", "ENOSYS", "ENOTSUP", "EOPNOTSUPP"];
export const DB_PUBLISH_CLAIM_SUFFIX = ".publish"; // D-1385-NOLINK-1: mkdir claim; its holder alone renames the temp DB into place
// D-1385-NOLINK-2: Windows answers mkdir with EPERM while another process removes the same claim dir.
export const DB_CLAIM_BUSY_CODES: readonly string[] = ["EEXIST", "EPERM"];
export const DB_PUBLISH_POLL_MS = 5; // D-1385-NOLINK-1: a creator that lost the claim checks for the published file this often
export const SQLITE_PRIMARY_CODE_MASK = 255; // DEVIATIONS D-M1-T5-1: extended result code -> primary code (low byte)
export const SQLITE_CORRUPT_CODE = 11; // impl/02 §6.1 error cases: SQLITE_CORRUPT -> DB_CORRUPT
export const SQLITE_NOTADB_CODE = 26; // DEVIATIONS D-M1-T5-1: SQLITE_NOTADB (garbage file) -> DB_CORRUPT
export const HOOK_P95_MS = 40; // GS6, DECISIONS-r9 V14: Claude Code wall
export const HOOK_CPU_OVER_NODE_MS = 20; // GS6: command hooks, CPU over bare Node
export const HOOK_COMBINED_P95_MS = 60; // GS6, A31: command hooks, wall
export const HOOK_TIMEOUT_MS = 5000; // impl/10 A2: hookTimeoutMs for spawn-based agents
export const EXIT_SIGTERM_MS = 2000; // GP9, #862
export const EXIT_SIGKILL_MS = 5000; // GP9, #862
// D-1561-EXIT-DRAIN-1 (#1561): after stdin EOF, the longest wait for the replies of requests read before it; under
// EXIT_SIGTERM_MS, so GP9 (exit < 2 s) holds when a reply never comes.
export const EXIT_DRAIN_MS = 1500;
export const GP9_EXIT_MS = 2000; // impl/14 harness lifecycle budget; TECH-SPEC GP9 "exit < 2 s"
export const COLD_START_MS = 1000; // GP4
export const TOOLS_TTL_MS = 3600000; // ADR-0007 (A1)
export const IN_PROCESS_TIMEOUT_MS = 0; // impl/10 §1.3: pi/opencode hookTimeoutMs "n/a (in-process, no spawn)"
export const MS_PER_DAY = 86400000; // DEVIATIONS D-M1-3: day-to-ms factor for the retention cutoffs

// Store (impl/02 §0; DEVIATIONS D-M1-3: impl/00 names NODE_MIN and INDEX_WRITE_CHUNK cover the rest)
export const PROJECT_KEY_HEX_LEN = 16; // impl/00 A5: first 16 hex chars of sha256(git common dir realpath)
// D-1572-CHUNK-SPAN-1 (#1572): a read of one source takes its chunks by rowid, one FTS5 lookup per rowid of its span, while
// the span is at most this share of the store's chunks; a source that holds more of the store is read by one scan. A
// lookup costs 2.0-3.6 times a scanned row (40 B to 4 KB bodies, node:sqlite 3.53), so the rowid read never costs more.
export const CHUNK_SPAN_SCAN_SHARE = 4;
export const SCHEMA_VERSION = 12; // ADR-0002 decision 2: PRAGMA user_version; 2 = cost dedup index (D-M5-arch-2); 3 = chunks title + porter (D-SEARCH-3); 4 = trigram table + vocab (D-SEARCH-4); 5 = line_units (r3-ledger); 6 = path labels with forward slashes (D-PATH-LABEL-1); 7 = per-source line unit rowid span (D-1401-UNITS-SPAN-1); 8 = events.subagent (D-1437-STATS-ROW-1); 9 = events.call_id (D-1440-CC-SUBAGENT-1); 10 = state read index (D-1457-LEAN-READ-2); 11 = recall read index (D-1505-RECALL-READ-1); 12 = per-source chunk rowid span (D-1572-CHUNK-SPAN-1)
export const RETENTION_IDLE_DAYS = 30; // impl/02 A-S1: row-level, age since last access
export const RETENTION_SIZE_CAP_BYTES = 524288000; // impl/02 A-S2 (Q7b): 500 MB of stored text per project (sources, line units, journal)
// #1424 D-1424-UPKEEP-1: a journal text that leaves keeps its first characters, the part recall ranks (rankTextOf), and then
// says so. Only text over UPKEEP_TEXT_MIN_BYTES: a shorter output went to the agent whole (ADR-0027 D1), so it stays whole.
export const UPKEEP_TEXT_KEEP = 2048;
export const UPKEEP_TEXT_MIN_BYTES = 4096;
export const UPKEEP_TEXT_NOTE = "[context-mode: the rest of this output is no longer stored, its size was ";
// #1424 D-1424-UPKEEP-1 (store/upkeep.ts): fixed, no setting. A write slice holds the lock for some tens of ms: this much
// journal text, or this much source text (an FTS delete costs far more per byte), a row counted as UPKEEP_ROW_COST bytes
// on top of its text; this many free pages given back. An FTS5 'merge' writes this many index pages at most, and begins with
// UPKEEP_MERGE_FIRST: what it reads for a page depends on the deleted entries between, so one that took over
// UPKEEP_MERGE_MS halves the next, and a faster one doubles it.
export const UPKEEP_TEXT_SLICE_BYTES = 4194304;
export const UPKEEP_SOURCE_SLICE_BYTES = 131072;
export const UPKEEP_ROW_COST = 4096;
export const UPKEEP_MERGE_PAGES = 250;
export const UPKEEP_MERGE_FIRST = 4;
export const UPKEEP_MERGE_MS = 50;
// An index with this little left is made again in one slice: UPKEEP_SOURCE_SLICE_BYTES of source text, or this many line units.
export const UPKEEP_FEW_UNITS = 10000;
export const UPKEEP_FREE_PAGES = 2000;
// The indexes are merged once the text of the sources deleted since the last merge is at least 1/2 of the text left: each
// merge rewrites the indexes, so its cost stays in proportion to what was deleted.
export const UPKEEP_GONE_SHARE = 2;
// Free pages go back to the disk once they are 32 MB and 1/4 of the file; below that the next writes use them again.
export const UPKEEP_FREE_MIN_BYTES = 33554432;
export const UPKEEP_FREE_SHARE = 4;
// The one VACUUM of a store from before starts after this long with no ctx_* reply, and looks for a new server this often.
export const UPKEEP_QUIET_MS = 20000;
export const UPKEEP_WATCH_MS = 250;
// The WAL is started again, in a few tries when it has this many frames (16 MB) or more and a reader is in the way; its file
// then gives back what is over UPKEEP_WAL_BYTES.
export const UPKEEP_WAL_FRAMES = 4096;
export const UPKEEP_WAL_TRIES = 5;
export const UPKEEP_WAL_BYTES = 16777216;
export const PROJECT_DEAD_IDLE_DAYS = 14; // DECISIONS-r9 V22 (#1024): project-level sweep, dead owner
// D-SWEEP-REOPEN-1: a project the sweep found dead is renamed <key> + this + <pid> first; it is deleted only when a
// second check there still finds it dead and no other connection has it open, else it goes back under its key.
export const PROJECT_SWEEP_ASIDE_INFIX = ".sweep-";
export const PROJECTS_DIR_NAME = "projects"; // PRD §4: <DATA_ROOT>/projects/<projectKey>/
export const DB_FILE_NAME = "context.db"; // PRD §4: one SQLite file per project
export const OWNERS_DIR_NAME = "owners"; // impl/02 §7, DEVIATIONS D-M1-T6-1: <projectDir>/owners/<serverId>.pid
export const OWNER_PID_EXT = ".pid"; // impl/02 §7, DEVIATIONS D-M1-T6-1: owner file extension
export const GIT_DIR_NAME = ".git"; // DEVIATIONS D-M1-T3-3: containmentRoot of a non-bare repo
export const GIT_WORKTREE_LINE_PREFIX = "worktree "; // DEVIATIONS D-M2-R7-1: `git worktree list --porcelain` path line
export const GIT_BARE_LINE = "bare"; // git worktree list --porcelain: the entry above is a bare repo, not a worktree (D-SEC-CONTAIN-1)
export const GITDIR_FILE_PREFIX = "gitdir: "; // D-M3-F-4: a .git file (linked worktree, submodule) names its git dir
export const GIT_COMMONDIR_FILE = "commondir"; // D-M3-F-4: <gitdir>/commondir of a linked worktree
export const GIT_HEAD_FILE = "HEAD"; // D-M3-F-4: a git dir has a HEAD file
export const WORKSPACE_FOLDER_FLAG = "--workspace-folder"; // DEVIATIONS D-M1-5: VS Code ${workspaceFolder} launch arg

// Sandbox and tools-exec (M2; impl/03 §2 step 3, §6 step 5; impl/04 §2.1, §2.3 steps 9, 11, 15)
export const EXEC_LANGUAGES = Object.freeze(["shell", "powershell", "javascript", "typescript", "python"] as const); // impl/04 §2.1, A9: named runtimes; any PATH runtime is also accepted
// A9: runtimes that take code with `-c`. D-DENY-SHELL-LANG-1: a ctx_execute language of this family (or "shell") gets the Bash deny rules.
export const SHELL_FAMILY: readonly string[] = Object.freeze(["sh", "bash", "zsh", "dash", "ksh", "fish"]);
export const PATHEXT_DEFAULT = ".COM;.EXE;.BAT;.CMD"; // impl/03 §2 step 3: Windows PATHEXT when the env var is unset
// D-1543-ALIAS-1: the folder of the Microsoft Store app execution aliases (%LOCALAPPDATA%\Microsoft\WindowsApps), compared without case,
// and the time one `<alias> --version` run gets (the Store installer stub answers in about 200 ms, a working alias in about 100 ms).
export const WIN_APP_ALIAS_DIR = "windowsapps";
export const APP_ALIAS_PROBE_TIMEOUT_MS = 5000;
// #1634 D-1634-NPM-TIMEOUT-1: the time upgrade gives each npm step, as the gh steps carry 10 s and 60 s. A global install
// that has not finished in ten minutes is stuck; `npm root -g` reads one config value.
export const NPM_INSTALL_TIMEOUT_MS = 600_000;
export const NPM_ROOT_TIMEOUT_MS = 60_000;
export const FETCH_MAX_HOPS = 5; // impl/03 §6 step 5: redirect hops; one more is FETCH_FAILED
export const SOURCE_LABEL_MAX_CHARS = 80; // impl/04 §2.3 step 15, §4 step 7: label = "<tool>:" + first line of the code, at most 80 chars
// D-1337-EXIT-SETTLE-1: appended to a ctx_execute reply when the command exited but a background process still held its output pipes.
export const BACKGROUND_HOLD_NOTE = "note: the command ended while a background process still held its output; that process was stopped, so output it would write later does not exist.";
export const CANCELLED_LINE = "Cancelled."; // impl/04 §2.3 step 11: reply on ctx.signal abort (not an ERROR_TEXT key)
export const BACKGROUND_REPLY_PREFIX = "started in background, pid "; // impl/04 §2.3 step 9, A11 (DECISIONS-r9 S5): + decimal pid, nothing after
export const PLAIN_OUTPUT_ENV: Readonly<Record<string, string>> = Object.freeze({ NO_COLOR: "1", FORCE_COLOR: "0" }); // impl/04 §2.3 step 6: plain child output (ctx_execute and run.mjs, D-M3-X1-4)

// impl/04 §4, ADR-0016 case B: the run.mjs wrapper and its search.mjs follow-up (DEVIATIONS D-M3-X1-1..5).
export const RUN_USAGE_LINE = "Usage: run.mjs <base64>"; // §4 step 1
export const SEARCH_USAGE_LINE = "Usage: search.mjs <source-id> <terms> [project-dir] [offset]"; // D-M3-X1-2, D-1466-TWIN-READ-1
export const RUN_FAIL_EXIT = 1; // §4 steps 1, 4: usage error or deny, the command never runs
export const RUN_TIMEOUT_EXIT = 124; // §4 step 11, A18: POSIX timeout convention
export const RUN_LABEL_PREFIX = "run.mjs:"; // §4 step 7 source label, + first line of the command
export const RUN_MORE_PREFIX = "more: node "; // §4 step 9, ADR-0016 template: + '<bundle>/search.mjs' <source-id> '<terms>' (D-CC-POINTER-5)
export const SEARCH_WRAPPER_FILE = "search.mjs"; // ADR-0016 more: line target, next to run.mjs (D-M3-X1-2)
export const RUN_WRAPPER_AGENT = "claude-code"; // D-M3-X1-3: case B deny + rewrite is the Claude Code mechanism (ADR-0016 Q3)
export const RUN_SESSION_PREFIX = "mcp:"; // §4 step 5, 00 A8: no MCP _meta, + a process-local id
// D-CR2-SID-1: the env var a host sets in the MCP server process to the session id its hooks receive.
// Claude Code 2.1.303 sets CLAUDE_CODE_SESSION_ID (probe: equals the hook payload session_id). A host not listed keeps mcp:<serverId>.
export const HOST_SESSION_ENV: Readonly<Partial<Record<string, string>>> = Object.freeze({ "claude-code": "CLAUDE_CODE_SESSION_ID" });
// D-1411-ZCODE-SID-1: the _meta key a host uses for the session id its hooks receive, when it is not sessionId.
// ZCode (zai-org/ZCode fec97590 mcpRequestMeta) sends _meta.session_id on every tools/call and sets no session env.
export const HOST_SESSION_META: Readonly<Partial<Record<string, string>>> = Object.freeze({ zcode: "session_id" });
// D-1531-CC-RESUME-SID-1 (#1531): the env var a host sets in its hook processes to its own pid, which is the MCP server's
// parent (Claude Code 2.1.347: CLAUDE_PID, live probe). SessionStart records pid -> session under
// <projectDir>/HOST_SESSIONS_DIR_NAME/<pid>HOST_SESSION_FILE_EXT (store/host-session.ts); the server reads its parent's record.
// D-1532-HOST-MESSAGE-1 (#1532): the envelopes a host sends through its prompt hook as a message of its own, not one the
// user typed (Claude Code 2.1.347 binary list; live: a background Bash or Agent end arrives as a whole <task-notification>).
// A prompt that is one whole envelope of these tags is kept as a session source under the tag name, never a `prompt` row.
export const HOST_MESSAGE_TAGS: Readonly<Partial<Record<string, readonly string[]>>> = Object.freeze({
  "claude-code": Object.freeze(["task-notification", "agent-message", "cross-session-message", "system-reminder", "system-note", "relay", "wake"]),
});
export const HOST_PID_ENV: Readonly<Partial<Record<string, string>>> = Object.freeze({ "claude-code": "CLAUDE_PID" });
export const HOST_SESSIONS_DIR_NAME = "hosts";
export const HOST_SESSION_FILE_EXT = ".json";

// Runtime
export const NODE_MIN = "24.15.0"; // S-NODE
export const DATA_ROOT = "~/.context-mode"; // PRD §4; the store module expands "~"
export const DATA_DIR_ENV = "CONTEXT_MODE_DATA_DIR"; // #1318 D-DATA-DIR-ENV-1: set and not empty, it replaces DATA_ROOT for every read and write
export const INTERNAL_ERROR_LINE = "Internal error. Fix: run ctx_doctor."; // impl/11 §5 step 7d, §7 table
export const REQUIRE_SECURITY_ENV = "CONTEXT_MODE_REQUIRE_SECURITY"; // v1 issue #468; DECISIONS-r9 E2

// Subagent tool-set sources (impl/08 §5.2, ADR-0016 "How the subagent's tools are known", DEVIATIONS D-M3-E3-1)
export const HOST_CONFIG_DIR_NAME = ".claude"; // project and user agents: <root>/.claude/agents/<type>.md
export const AGENTS_DIR_NAME = "agents"; // also the plugin's own agents/ dir under its installPath
export const AGENT_FILE_EXT = ".md";
export const SYNCED_PLUGINS_DIR_NAME = "synced"; // D-CC-POINTER-3 (#1342): <claude dir>/plugins/synced/<id>/<plugin>/agents
export const HOST_PLUGINS_DIR_NAME = "plugins"; // ~/.claude/plugins/installed_plugins.json
export const INSTALLED_PLUGINS_FILE = "installed_plugins.json";
// #1519 D-1519-CC-MARKET-UNDO-1: `claude plugin marketplace add` keeps a marketplace in settings.json extraKnownMarketplaces
// and in plugins/known_marketplaces.json (Claude Code 2.1.346); setup reads the user's context-mode one before it runs.
export const CLAUDE_MARKETPLACES_KEY = "extraKnownMarketplaces";
export const KNOWN_MARKETPLACES_FILE = "known_marketplaces.json";
export const PLUGIN_AGENT_SEPARATOR = ":"; // plugin agent type "<plugin>:<agent>"
export const PLUGIN_KEY_SEPARATOR = "@"; // installed_plugins.json key "<plugin>@<marketplace>"
// D-DOC-D3-SCOPE-1: Claude Code 2.1.274 writes scope + projectPath per installed_plugins.json entry and counts an
// enabledPlugins value only when it is true; settings merge local > project > user. A local/project entry applies
// only to its projectPath. Lower rank wins. A plugin MCP server gets CLAUDE_PLUGIN_ROOT = the dir the host runs.
export const CLAUDE_PLUGIN_ROOT_ENV = "CLAUDE_PLUGIN_ROOT";
export const CLAUDE_PROJECT_DIR_ENV = "CLAUDE_PROJECT_DIR";
export const ENABLED_PLUGINS_KEY = "enabledPlugins";
export const SETTINGS_LOCAL_FILE = "settings.local.json";
export const DEFAULT_PLUGIN_SCOPE = "user"; // an entry without scope (record v1) is a user install
export const PROJECT_PLUGIN_SCOPES: readonly string[] = Object.freeze(["local", "project"]);
export const PLUGIN_SCOPE_RANK: Readonly<Record<string, number>> = Object.freeze({ local: 0, project: 1, user: 2, managed: 2 });
export const FRONTMATTER_FENCE = "---";
export const FRONTMATTER_TOOLS_KEY = "tools";
export const FRONTMATTER_DISALLOWED_KEY = "disallowedTools";
export const MCP_SERVER_TOOL_PREFIX = "mcp__"; // Claude-shape MCP name; a bare "mcp__<server>" rule covers all its tools
// D-1402-PLUGIN-CALL-1 (#1402): Claude Code gives a plugin mod's $.mcp.call this tool_use_id prefix (2.1.322 d6n/s_r);
// the result goes back to the mod in a virtual message, never to the model.
export const PLUGIN_CALL_ID_PREFIX = "toolu_plugin_";
// D-1471-SCRIPT-CALL-1 (#1471): Claude Code Code Mode gives a tool call made inside a script one of these tool_use_id
// prefixes (2.1.331 Dmt: startsWith("repl_") || startsWith("toolu_cc_")); the result goes back to the script, never to the model.
export const SCRIPT_CALL_ID_PREFIXES: readonly string[] = Object.freeze(["repl_", "toolu_cc_"]);
export const MCP_NAME_JOIN = "__"; // Claude-shape join between server and tool name
export const GEMINI_MCP_PREFIX = "mcp_"; // generateValidName(): "mcp_" + server + "_" + tool (ADR-0016 Gemini row)
export const GEMINI_NAME_EXTRA_CHARS = "_-.:"; // kept besides A-Z a-z 0-9; any other char becomes "_"

// D-M7-RR-2: no caller since the hints are retired; kept because tests/contracts pins it.
// MCP_HINT_EVERY: 10, or env CTX_MCP_HINT_EVERY when it is a positive safe integer (Q1, A-C4).
// Read once at process start (impl/09 A20).
const MCP_HINT_EVERY_DEFAULT = 10;
function readHintEvery(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return MCP_HINT_EVERY_DEFAULT;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : MCP_HINT_EVERY_DEFAULT;
}
export const MCP_HINT_EVERY = readHintEvery(process.env.CTX_MCP_HINT_EVERY);

// Live E2E harness (ADR-0017, ADR-0013)
export const LIVE_MODEL = "claude-sonnet-5";
export const LIVE_EFFORT = "low";
export const LIVE_BUDGET_USD = 0.25;
export const LIVE_SKIP_LIMIT = 3;
export const README_MAX_LINES = 700; // ADR-0015: CI cap on README.md length (D-README-THESIS-1: 200 -> 400; D-README-DWELL-1: 400 -> 600; D-TIC-README-1: 600 -> 650; D-TIC-README-3: 650 -> 700)

// Enforcement (M3; impl/08 §2.3 step 2a, §2.4, §6.1 steps 3, 5b, 5d, 6, §6.2; DEVIATIONS D-M3-arch-5:
// the text templates are fixed strings here; the Read deny is a src/prompt template, D-DU-DENY-1).
export const MAX_NEST_DEPTH = 32; // impl/08 §2.3 step 2a, ADR-0008 "Parse errors": deeper -> construct "nesting-too-deep"

// impl/08 §6.1 step 6: Read (or one-file shell dump) over OUTPUT_CAP with no offset/limit. The text is the
// src/prompt/hooks/read-deny.md template (D-DU-DENY-1, src/core/policy/read-deny.ts); this caps its fixed bytes.
export const READ_DENY_FIXED_CAP = 120;
// D-R48-OWN-FILE-1 (#1326): the shared skill dir of the Agent Skills layout (~/.agents/skills), read by several agents.
export const SHARED_SKILLS_DIR = Object.freeze([".agents", "skills"] as const);

// impl/08 §6.2, ADR-0008 "Deny message" (kept verbatim). Lines, joined by "\n":
//   DENY_PREFIX + DENY_WHAT[kind] + DENY_WHAT_SUFFIX
//   DENY_RUN_HERE_LINE
//   DENY_TOOL_LABEL + row.toolNamePrefix + tool name
//   {"language":"shell","code":<cmd>,"intent":<description or DENY_INTENT_DEFAULT>}
export const DENY_PREFIX = "context-mode: ";
export const DENY_WHAT: Readonly<Record<"curl" | "http" | "build" | "webfetch", string>> = Object.freeze({
  curl: "This curl/wget call", http: "This inline HTTP call", build: "This build command", webfetch: "WebFetch",
});
export const DENY_WHAT_SUFFIX = " sends its body into the conversation.";
export const DENY_RUN_HERE_LINE = "Run it here instead; the full output is indexed and only the part that matches your intent comes back.";
export const DENY_TOOL_LABEL = "Tool: ";
export const DENY_INTENT_DEFAULT = "state what you need";
export const DENY_EXEC_TOOL = "ctx_execute"; // curl/http/build alternative
// D-1558-NO-CTX-TOOLS-1 (#1558): the tools a replace (ctx_search) and a redirect (ctx_execute) send the caller to. An
// in-process host that did not take both gets neither: the output reaches it whole and the call runs.
export const ROUTE_TOOLS = Object.freeze(["ctx_search", DENY_EXEC_TOOL] as const);
// WebFetch alternative: index the URL, then search it. impl/08 B1: v2 names only (ctx_index absorbs the retired v1 fetch tool).
export const DENY_WEBFETCH_TOOLS = Object.freeze(["ctx_index", "ctx_search"] as const);

export const USER_DENY_REASON_PREFIX = "Blocked by security policy: matches deny pattern "; // impl/08 §6.1 step 3, v1 text verbatim; + pattern
export const USER_ASK_REASON_PREFIX = "context-mode: this call matches your ask rule "; // D-1465-CC-ASK-1; + pattern
export const POLICY_UNREADABLE_LINE = "context-mode: your deny rules could not be read. Fix: run ctx_doctor."; // DECISIONS-r9 E2
export const PARSE_ERROR_DENY_LINE = "context-mode: could not parse this command; it may be blocked by your own rules. Run it through ctx_execute instead."; // impl/08 §6.1 step 5b, Q4

// D-HNE-GUARD-1: a hook never errors. On any internal failure it exits 0 with a valid decision for its host, built from
// this table with no store access: own ctx_* tools and tools that cannot flood the context are allowed; shell, large
// Read, grep and fetch tools are denied with the usual redirect plus one line naming the error and "run ctx_doctor".
export const HOOK_ERROR_LOG_FILE = "hook-errors.log"; // <DATA_ROOT>/hook-errors.log, one JSON line per failure, append only
export const HOOK_LOG_TAIL_BYTES = 65536; // ctx_doctor reads only this tail of the log; the file itself is never cut
export const HOOK_FAIL_TOOL_KEYS = Object.freeze(["tool_name", "toolName", "tool"] as const); // tool name key of every host payload
export const HOOK_FAIL_EVENT_KEYS = Object.freeze(["hook_event_name", "hookEventName", "type"] as const);
export const HOOK_FAIL_INPUT_KEYS = Object.freeze(["tool_input", "toolArgs", "input", "args"] as const);
export const HOOK_FAIL_CWD_KEYS = Object.freeze(["cwd", "directory"] as const);
export const HOOK_FAIL_PRE_EVENTS = Object.freeze(["pretooluse", "beforetool", "tool_call", "execute.before", "tool.execute.before"]); // lower case; every host's pre-tool event name, next to the adapter row's own eventMap name
export const HOOK_FAULT_ENV = "CM_HOOK_FAULT"; // test seam: one of HOOK_FAULT_STAGES makes that stage throw once, so every failure path is testable
export const HOOK_FAULT_STAGES = Object.freeze(["decode", "project", "policy", "store", "encode"] as const);
export const HOOK_FAIL_TOOLS = Object.freeze({
  shell: Object.freeze(["Bash", "bash", "shell"]),
  read: Object.freeze(["Read", "read_file"]),
  grep: Object.freeze(["Grep", "grep_search"]),
  fetch: Object.freeze(["WebFetch", "web_fetch", "fetch"]),
});
export function HOOK_FAIL_LINE(label: string, prefix: string): string { return `${DENY_PREFIX}the hook failed (${label}). Fix: run ${prefix}ctx_doctor.`; } // prefix: the host's own tool prefix (D-HL-NAMES-1)
// D-1538-LITERAL-CALL-1 (#1538): each redirect shows one literal ctx_execute call that passes the schema as is, not the
// signature form, which small models copied into the language field. Each text is no longer than before.
/** #1620 D-1620-OMP-RANGE-HINT-1: the host whose read takes the line range in `path` (D-1392-OMP-RANGE-1), not offset/limit. */
export const PATH_RANGE_AGENT = "omp";
export const HOOK_FAIL_REDIRECT = Object.freeze({
  read: 'Read it in parts with offset and limit, or call ctx_execute({language:"shell",code:"head -50 FILE"}); print only the answer.',
  // #1620 D-1620-OMP-RANGE-HINT-1: the read redirect for a host whose read takes the line range in the path (OMP).
  readPath: 'Call read({"path":"FILE:1-200"}) or ctx_execute({language:"shell",code:"head -50 FILE"}); print only the answer.',
  shell: 'Call ctx_execute({language:"shell",code:"ls"}) or ctx_batch instead; only the part that matches your intent comes back.',
  grep: 'Call ctx_execute({language:"shell",code:"grep -rn x ."}), or ctx_index the files and query ctx_search.',
  fetch: "Index the URL with ctx_index and query it with ctx_search.",
});
export function D5_LAST_HOOK_ERROR(ts: string, stage: string, label: string): string { return `; last hook error ${ts} at ${stage} (${label}), stack in ${HOOK_ERROR_LOG_FILE}`; }
// D-D5-PAST-1: a line older than the start of this doctor run is history, shown with its time, never as a current failure.
export function D5_PAST_HOOK_ERROR(ts: string, stage: string, label: string): string { return `; past hook error ${ts} at ${stage} (${label}), before this run, stack in ${HOOK_ERROR_LOG_FILE}`; }

// impl/08 §6.1 step 5d, DECISIONS-r9 E4. D-M7-RR-2: step 5d (bounded -> no hint) is retired with the hints; the
// set stays only because tests/contracts pins it (not owned by this change).
// E3: CONTEXT_MODE_BASH_NUDGE_MIN_COMMAND_BYTES is not ported.
export const BOUNDED_COMMANDS = Object.freeze(["pwd", "whoami", "uname", "id", "realpath", "ln"] as const);
export const BOUNDED_GIT_SUBCOMMANDS = Object.freeze(["status"] as const); // `git status`
export const VERSION_PROBE_FLAGS = Object.freeze(["--version", "-v"] as const); // any argv0 whose only arg is one of these
export const BOUNDED_UNLESS_VERBOSE = Object.freeze(["cp", "mv", "rm"] as const);
export const VERBOSE_FLAGS = Object.freeze(["-v", "--verbose"] as const); // any of these in args removes BOUNDED_UNLESS_VERBOSE commands out of the set

// impl/08 §2.4: closed jq filter whitelist, checked by walking the string (no regex). After stripping quotes the
// filter is exactly `identity`, exactly `length`, a dotted path (fieldSep + [A-Za-z0-9_]+, repeated), or a dotted
// path followed by `pipeLength` (spaces around "|" allowed). Anything else -> not a bounded sink.
export const JQ_WHITELIST: Readonly<{ identity: "."; length: "length"; pipeLength: "| length"; fieldSep: "." }> =
  Object.freeze({ identity: ".", length: "length", pipeLength: "| length", fieldSep: "." });

// TOOL_PREFIX_SLOT is replaced by row.toolNamePrefix in deny and resume texts. The PreToolUse hint texts
// (BASH/GREP/READ/MCP_HINT, HINT_KEY) are retired: D-M7-RR-2, DECISIONS-r10 (2).
export const TOOL_PREFIX_SLOT = "{prefix}";
export const DENY_WEBFETCH_JOIN = ", then "; // "Tool: <p>ctx_index, then <p>ctx_search"
export const POLICY_UNREADABLE_WARNING = "context-mode: your deny rules could not be read, so they are not applied. Fix: run ctx_doctor."; // E2, flag unset (stderr)
// ADR-0008 item 6, #1006/#945: WebFetch to these hosts (or a subdomain) is never denied (claude.ai artifacts).
export const NEVER_DENY_HOSTS = Object.freeze(["claude.ai", "claude.site", "claudeusercontent.com"] as const);

// impl/08 §6.1 step 5c rule tables (argv0 compared lowercased, after unwrap and baseName).
export const CURL_COMMANDS = Object.freeze(["curl", "wget"] as const);
// ADR-0008 "#166 silent/verbose curl checks stay" (v1 routing.mjs:745-765): a body that goes to a file or a bounded
// sink is still a deny when the call is not silent (progress meter on stderr) or is verbose.
export const CURL_SILENT_FLAGS: Readonly<Record<"curl" | "wget", { short: string; long: string }>> =
  Object.freeze({ curl: { short: "s", long: "--silent" }, wget: { short: "q", long: "--quiet" } });
export const CURL_VERBOSE_FLAGS = Object.freeze(["-v", "--verbose", "--trace", "--trace-ascii"] as const);
export const CURL_DUMP_HEADER_FLAG = "-D"; // "-D -": headers to stdout
export const BUILD_COMMANDS = Object.freeze(["gradlew", "gradle", "mvnw", "mvn", "sbt"] as const);
// Inline HTTP: FETCH_CALL + one of FETCH_QUOTES + HTTP_SCHEME, or any INLINE_HTTP_CALLS substring, in a command's raw text.
export const FETCH_CALL = "fetch(";
export const FETCH_QUOTES = "'\"`";
export const HTTP_SCHEME = "http";
export const INLINE_HTTP_CALLS = Object.freeze(["requests.get(", "requests.post(", "requests.put(", "http.get(", "http.request("] as const);
// impl/08 §6.1 step 6a (DECISIONS-r8 "Other hosts"): one-file shell dumps on hosts with no Read tool.
export const SHELL_DUMP_COMMANDS = Object.freeze(["cat", "head", "tail", "sed", "less", "jq", "bat", "more"] as const);
export const DUMP_COUNT_COMMANDS = Object.freeze(["head", "tail"] as const); // bound by a count flag
export const DUMP_COUNT_FLAGS = Object.freeze(["-n", "-c", "--lines", "--bytes"] as const); // also "-n20", "--lines=20", "-20"
// #1517 D-1517-BYTE-COUNT-1: a byte count bounds a dump only as an unsigned integer <= OUTPUT_CAP (as headBounded for a pipe sink).
export const DUMP_BYTE_FLAGS = Object.freeze(["-c", "--bytes"] as const);
export const SED_COMMAND = "sed";
export const SED_QUIET_FLAGS = Object.freeze(["-n", "--quiet", "--silent"] as const); // "sed -n" only
export const JQ_COMMAND = "jq"; // a dump only with the identity filter (D-M3-E4-7)
// impl/08 §6.1 step 6: Read input path key per host shape (Claude file_path, Gemini/Qwen absolute_path, path). D-M3-E4-4.
export const READ_PATH_KEYS = Object.freeze(["file_path", "absolute_path", "path", "filePath"] as const); // filePath: OpenCode (D-R44-OC-READ-1)
export const READ_PATH_LIST_KEY = "filePaths"; // OpenCode 2 multi-read: an array of paths (D-R44-OC-READ-1)
// D-R47-READ-MEDIA-1 (#1321, #1324): a read the host shows as an image or document block costs image tokens, not
// text bytes, so the Read size deny and the replace skip it. A file is media when its extension AND its first bytes
// name the same type (Claude Code picks by extension, Pi and OpenCode by the first bytes; both must agree).
export const READ_MEDIA_TYPES = Object.freeze({
  png: { exts: [".png"], sig: [{ at: 0, bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] }] },
  jpeg: { exts: [".jpg", ".jpeg"], sig: [{ at: 0, bytes: [0xff, 0xd8, 0xff] }] },
  gif: { exts: [".gif"], sig: [{ at: 0, bytes: [0x47, 0x49, 0x46, 0x38] }] }, // "GIF8"
  webp: { exts: [".webp"], sig: [{ at: 0, bytes: [0x52, 0x49, 0x46, 0x46] }, { at: 8, bytes: [0x57, 0x45, 0x42, 0x50] }] }, // "RIFF" .... "WEBP"
  pdf: { exts: [".pdf"], sig: [{ at: 0, bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] }] }, // "%PDF-"
} as const);
export type ReadMediaType = keyof typeof READ_MEDIA_TYPES;
export const READ_MEDIA_SNIFF_BYTES = 12; // the longest signature end (webp: 8 + 4)
const READ_IMAGES: readonly ReadMediaType[] = Object.freeze(["png", "jpeg", "gif", "webp"]);
const READ_IMAGES_AND_PDF: readonly ReadMediaType[] = Object.freeze([...READ_IMAGES, "pdf"]);
/** Per host, the media its own read tool returns as a block (host source checked, D-R47-READ-MEDIA-1). Claude Code
 *  Read: images + PDF blocks. Gemini/Qwen read_file: inlineData. OpenCode read: MEDIA_MIMES (png, jpeg, gif, webp, pdf).
 *  Pi read: image attachments, a PDF comes back as text. VS Code read_file: images go to its own view_image tool.
 *  ZCode Read (#1333, zai-org/ZCode a9fe401e apps/zcode-cli/packages/core/src/tool/handlers/read.ts:185, read-image.ts:134):
 *  png/jpeg/gif/webp become an image block; a PDF is a block only when the model has supportsPdf (read.ts:195), else text.
 *  Codex has no Read tool (images go to its own view_image, codex-rs core/src/tools/handlers/view_image.rs:75); copilot-cli
 *  ships a closed binary and kiro a closed host, so no media path is checked there.
 *  A host with no checked media path keeps the size deny for every file. */
export const READ_MEDIA_BY_AGENT: Readonly<Record<AgentId, readonly ReadMediaType[]>> = Object.freeze({
  "claude-code": READ_IMAGES_AND_PDF, gemini: READ_IMAGES_AND_PDF, qwen: READ_IMAGES_AND_PDF, opencode: READ_IMAGES_AND_PDF,
  pi: READ_IMAGES, omp: READ_IMAGES, vscode: READ_IMAGES, zcode: READ_IMAGES, "copilot-cli": [], codex: [], kiro: [],
});

// impl/09 §4 hooks dispatch (DEVIATIONS D-M3-H2-1..6). Keys and texts the dispatch reads; no numbers.
export const OWN_TOOL_PREFIX = "ctx_"; // §4.6 step 1: canonical names of this server's own tools
export const SHELL_TOOL = "Bash"; // §4.6 step 2: canonical shell tool -> journal kind "cmd"
export const EDIT_TOOLS = Object.freeze(["Write", "Edit"] as const); // §4.6 step 2 -> journal kind "edit"
export const EDIT_PATH_KEYS = Object.freeze(["file_path", "path"] as const); // §4.6 step 3 path field, in order
export const EXIT_CODE_LINE_PREFIX = "Exit code "; // §4.6 step 3, ADR-0009 §1: first result line
export const RESUME_HINT_KEY = "resume-hint"; // §4.3 step 2 onceKey
export const COMPACT_STATE_KEY = "compact-state"; // §4.3 step 1 onceKey
export const PENDING_COMPACT_KEY = "pending-compact"; // §4.4 step 2 onceKey
export const PENDING_COMPACT_META_PREFIX = "pending_compact:"; // ADR-0009 §6 meta key, + session id
export const PENDING_COMPACT_FLAG = "1";
// DECISIONS-r11 (B) turn-boundary recall: after a compaction, each UserPromptSubmit ranks journal rows by BM25
// against the prompt and injects whole rows. RECALL_MIN_SCORE is the -bm25 floor of the top row (rankTexts
// "any"): on the T-CMP fixtures the asked-for row scores 6.49-10.58 and unrelated prompts top out at 4.08.
export const RECALL_BUDGET_BYTES = 2048; // whole recall block, wrapper included (same size as STATE_BUDGET)
export const RECALL_MIN_SCORE = 5;
export const RECALL_MAX_ROWS = 340; // newest rows read per prompt (= MAX_CANDIDATES_TOTAL)
export const COMPACTED_META_PREFIX = "compacted:"; // meta key + session id: a compaction happened in this session
// D-0027-LOSTBET-1 (ADR-0027 D3, FR5, 10.7): meta keys + session id + ":" + tool key. BET_META_PREFIX notes a replaced
// full Read of a file (the bet); LOSTBET_META_PREFIX marks a lost bet, so later outputs with that key pass whole up to
// OUTPUT_CAP for the rest of the session. A compaction clears the session's lostbet marks.
export const BET_META_PREFIX = "bet:";
export const LOSTBET_META_PREFIX = "lostbet:";
export const RECALL_UNITS_SEEN_META_PREFIX = "recall_units_seen:"; // r3-ledger: JSON "source:ord" list of line units already injected
export const UNITS_ANCESTOR_FACTOR = 8; // D-UNITS-BOUND-1: ancestor copies per output <= this x its bytes (0 of 680k units in 3520 real files drop a parent at 8)
// D-1330-RECALL-PROMPT-1 (#1330): the recall query is the current prompt only, its first distinct words up to this
// count, so a long prompt costs the same as a 64-word one (aron-intframe: prompt only 1 ms, 31/40 found).
export const RECALL_QUERY_MAX_TERMS = 64;
export const RECALL_UNIT_CANDIDATES = 64; // r3-ledger: line units read per recall query (one ranked FTS query)
export const RECALL_RANK_MARGIN_MS = 1500; // D-1504-RECALL-ROOM-1: the unit ranking stops this long before HOOK_TIMEOUT_MS, counted from the hook run's start (D-1536-HOOK-RUN-1)
// D-1623-RANK-START-1 (#1623): a unit ranking starts only this long after the hook run's start. Its first step (bm25's
// document counts of the query terms over the whole line_units table) runs inside SQLite, where the deadline clock cannot
// stop it; a ranking that starts this late leaves it a margin before the deadline (RECALL_RANK_MARGIN_MS) to run in.
export const RECALL_RANK_START_MS = HOOK_TIMEOUT_MS - 2 * RECALL_RANK_MARGIN_MS;
export const RECALL_SEEN_META_PREFIX = "recall_seen:"; // meta key + session id: JSON seq list already injected
export const RECALL_OPEN_TAG = "<context_mode_recall>";
export const RECALL_CLOSE_TAG = "</context_mode_recall>";
export const RECALL_OTHERS_LINE = "Other sessions, not requests:"; // D-1676-OTHER-SESSIONS-1: over the rows of other sessions of the worktree
export const RECALL_KEY = "recall"; // (B) onceKey of the recall hint (the seen list, not a marker, stops repeats)
// §4.3 step 3 text; {prefix} is row.toolNamePrefix so it names the platform tool (GP6/hint-names-platform-tool, D-M3-H2-2).
export const RESUME_HINT = "This session may have run before. Call {prefix}ctx_resume for a summary of what happened.";
export const SUBAGENT_SOURCE_PREFIX = "subagent:"; // §4.6 step 5 source label: + canonical name + ":" + turn
export const RUN_WRAPPER_FILE = "run.mjs"; // §4.5 step 3 case B, D-M3-arch-3: next to hook.mjs
export const RUN_WRAPPER_NODE = "node"; // case B wrapper command head
export const RUN_WRAPPER_MIN_ARGS = 2; // D-SEC-SHELL-1 (M5): <dir>/run.mjs and the base64url command, the least a wrapper call carries
// ADR-0016 case B deny reason (drafts.md deny-subagent-run, D-M3-F-7): the subagent has Bash and no ctx tools,
// so the reason names only the run.mjs line the encoder puts above it, never a ctx_* tool.
export const SUBAGENT_RUN_DENY = "context-mode: This command sends its body into the conversation.\nRun the command on the line above with Bash instead. It runs the same command in the same folder, indexes the full output and prints only the part that matches your intent, with the same exit code.";
export const AGENT_ARG = "--agent"; // hook entry argv flag (impl/09 §5.2 step 1)

// M4 tools-session (impl/06 §2-§6; DEVIATIONS D-M4-arch-3..5). impl/06 gives these as exact reply texts,
// so they are fixed lines here, not ERROR_TEXT keys (same rule as CANCELLED_LINE); impl/06 owns no constant.
export const DECAY_SCALE = 1000; // impl/06 §2 step 6: undoes the x1000 baked into DECAY_X1000
export const PERCENT_SCALE = 100; // impl/06 §5: reduction_pct = saved / max(1, produced) * 100
export const SQLITE_BUSY_CODE = 5; // impl/06 §6 errors: SQLITE_BUSY primary code (via SQLITE_PRIMARY_CODE_MASK) -> PURGE_BUSY_LINE

// ctx_resume (impl/06 §4 errors and step 5)
export const RESUME_UNKNOWN_FIELD_LINE = "ctx_resume: unknown field — only session and seq are accepted.";
export const RESUME_NO_SESSION_LINE = "ctx_resume: no session id — pass session or call from an active session.";
export function RESUME_NO_ROW_LINE(seq: number): string {
  return `ctx_resume: no row at seq ${seq} for this session.`;
}
export const RESUME_EMPTY_LINE = "ctx_resume: no journal rows for this session yet."; // not an error (step 5)

// ctx_stats (impl/06 §5; DEVIATIONS D-M4-arch-4: sums sandbox_bytes/returned_bytes)
export const STATS_UNKNOWN_FIELD_LINE = "ctx_stats: unknown field — this tool takes no arguments.";
export function STATS_SUMMARY(allTimePct: number, sessionPct: number): string {
  return `ctx_stats: ${allTimePct}% kept out all-time, ${sessionPct}% this session.`;
}
export const STATS_COLUMNS = Object.freeze(["Scope", "Produced", "Returned", "Saved", "Reduction %"] as const);
// D-1437-STATS-ROW-1: the subagent type stored when a subagent call names none (ADR-0016: agent_id alone marks it).
export const SUBAGENT_NO_TYPE = "subagent";
export const STATS_NO_DATA = "no data — no tool calls recorded yet"; // step 4, PRD §12
// D-STATS-REPORT-1: the detailed report, in a ```text block above the table. Plain text, at most
// STATS_WIDTH columns per line, same journal -> same bytes. Positive labels only.
export const STATS_WIDTH = 80;
export const STATS_BYTES_PER_TOKEN = 4; // a rough estimate, labelled "about" in the report
export const STATS_MAX_TOOL_ROWS = 12;
// Report layout (columns) and units; stats.ts holds no number literal but 0 and 1 (M4 lint).
export const STATS_LABEL_W = 21; // label column, two spaces of indent before it
export const STATS_LABEL_MAX = 20; // longest label text; a longer one ends in "…"
export const STATS_CALLS_W = 7;
export const STATS_NUM_W = 11;
export const STATS_PCT_W = 8;
export const STATS_KIND_W = 9;
export const STATS_HEAD_BAR = 40;
export const STATS_ROW_BAR = 8;
export const STATS_KIND_BAR = 20;
export const STATS_KIB = 1024;
export const STATS_MILLION = 1_000_000;
export const STATS_MS_PER_MINUTE = 60_000;
export const STATS_MINUTES_PER_HOUR = 60;
export const STATS_HOURS_PER_DAY = 24;
export const STATS_CLOCK_DIGITS = 2;
export const STATS_REPORT_TITLE = "context-mode stats";
export const STATS_EMPTY_LINES = Object.freeze([
  "Ready. Your savings show up here after the first tool call.",
  "Large outputs from ctx_execute, ctx_batch and ctx_index stay in the",
  "sandbox, and only the short answer goes to the chat.",
] as const);
// Journal kinds in report order (schema.ts events.kind; `cost` rows are usage events, not shown).
export const STATS_KIND_LABELS = Object.freeze([
  // D-STATS-FIX-1 (8): the first five rows are call kinds, so they add up to the calls of the scope line.
  ["index", "Content indexed"], ["edit", "File edits"], ["toolerr", "Issues kept"],
  ["decision", "Your decisions"], ["cmd", "Other tool calls"], ["prompt", "Your prompts"],
] as const);
export const STATS_JOURNAL_HINTS = Object.freeze([
  "ctx_resume brings back your last task, files changed and open issues",
  "after a compact or a restart; ctx_search finds indexed content by words.",
] as const);

// D-STATS-VALUE-1: the business-value lines of the report (context window, hook work, largest outputs,
// index and search, last 7 days, footer). Same rules: plain text, STATS_WIDTH columns, no clock.
export const STATS_WINDOW_TOKENS = 200_000; // Claude context window size (Anthropic models overview), labelled "about"
export const STATS_THOUSAND = 1000; // K, M, B, T steps of a token count
export const STATS_WHOLE_FROM = 10; // at or past this, a whole number (token steps, windows); below it one decimal
export const STATS_DAYS = 7; // UTC days in "Last 7 days", ending on the day of the latest row
export const STATS_TOP_OUTPUTS = 3;
export const STATS_CARD_W = 19; // one card column: 4 cards = 76 columns with the indent
export const STATS_DAY_BAR = 48; // the largest day of the "Last 7 days of use" chart
// D-STATS-FIX-1 (3): the two assumptions of the token line, named on the line below it.
export const STATS_TOKEN_NOTE = "  (at 4 bytes per token; a Claude context window is 200K tokens)";
// The plugin's own ways of saving, in bar order: [key, bar character, legend name].
export const STATS_WAYS = Object.freeze([
  ["sandbox", "█", "sandbox run"], ["index", "▓", "index + search"],
  ["redirect", "▒", "hook sent to sandbox"], ["replace", "░", "hook cut down"],
] as const);
export const STATS_INDEX_TOOLS: readonly string[] = Object.freeze(["ctx_index", "ctx_search"]);
// D-STATS-FIX-1 (11): the funnel link carries UTM; the repo line reads ISSUE_REPO_SLUG (one place for the org move).
// D-OSS-GW-LINK-1: the link opens the plugin page (/engine), not the site root, and fits the 80-column report.
export const STATS_FOOTER_URL = "https://contextmode.ai/engine?utm_source=ctx_stats&utm_medium=stats";

// ctx_purge (impl/06 §6)
export const PURGE_SCOPES = Object.freeze(["session", "source", "project"] as const);
export const PURGE_NO_SCOPE_LINE = "ctx_purge: pick one scope — session, source, or project.";
export const PURGE_MANY_SCOPES_LINE = "ctx_purge: pick only one scope — session, source, or project.";
export const PURGE_BUSY_LINE = "ctx_purge: database busy — try again."; // no retry loop on top of DB_TIMEOUT_MS
export function PURGE_SUMMARY(rows: number, scope: (typeof PURGE_SCOPES)[number]): string {
  return `ctx_purge: deleted ${rows} rows (scope: ${scope}). This cannot be undone.`;
}

// decision rows and the reserved search label (ADR-0009 §8.2, DECISIONS-r6 D3, DEVIATIONS D-M4-arch-5)
export const DECISION_SOURCE = "decision"; // reserved ctx_search source label and its chunk source label
export const DECISION_USER_LABEL = "decision (user)"; // ctx_index renames a user label equal to DECISION_SOURCE
export const DECISION_TOOL = "AskUserQuestion"; // rule 1: PostToolUse of this tool
export const DECISION_ANSWERS_KEY = "answers"; // rule 1: tool_response.answers (JSON); non-JSON writes no row
export const DECISION_OPTION_KEY = "option"; // rule 2: journal key of an option-echo row
export const DECISION_LABEL_JOIN = " | "; // rule 1: multi-select labels

// ctx_doctor D1 / ctx_upgrade release source (impl/07 §5 D1, ADR-0011; DEVIATIONS D-M5-arch-5)
export const RELEASE_REPO_URL = "https://github.com/mksglu/context-mode.git"; // D1: git ls-remote --tags; ctx_upgrade: git clone of release
export const RELEASE_BRANCH = "release"; // CI build output only (PRD §6)
export const BUNDLE_SHA_DEFINE = "__CTX_BUNDLE_SHA__"; // the one esbuild `define` key the release build sets to the commit sha
declare const __CTX_BUNDLE_SHA__: string | undefined;
// Release build: the commit sha of this bundle. Dev/test build (no define): undefined, D1 reports UNKNOWN.
export const BUNDLE_SHA: string | undefined = typeof __CTX_BUNDLE_SHA__ === "string" ? __CTX_BUNDLE_SHA__ : undefined;

// ctx_doctor (impl/07 §4-§5, ADR-0010; DEVIATIONS D-M5-C2-1). Order is the fixed row order; labels are ADR-0010's check names.
export const DOCTOR_CHECK_ORDER = Object.freeze(["D1", "D2", "D3", "D4", "D5", "D5b", "D6", "D7", "D8", "D9", "D10", "D11"] as const);
export const DOCTOR_LABEL: Readonly<Record<(typeof DOCTOR_CHECK_ORDER)[number], string>> = Object.freeze({
  D1: "version", D2: "node", D3: "host config", D4: "old entries", D5: "hook round trip", D5b: "double-fire",
  D6: "MCP", D7: "project and worktree", D8: "context.db", D9: "index", D10: "enforcement mode", D11: "shell",
});
export const HOOK_FIXTURE_DIR = "fixtures"; // impl/00 §1 file tree: <bundle>/fixtures/hook-roundtrip.json (D-M5-arch-4)
export const HOOK_FIXTURE_FILE = "hook-roundtrip.json"; // D5 fixture, one JSON object keyed by agent id
export const HOOK_ENTRY_FILE = "hook.mjs"; // D5 runs this next to the server bundle (D-M3-arch-3)
export const REPORT_HEADER = "| Check | Status | Detail | Fix |"; // impl/07 §4 Output
export const REPORT_HEADER_RULE = "|---|---|---|---|";
export const REPORT_COMMAND_PREFIX = "Run in a terminal: "; // ADR-0019 D7: one keyless line after the rows, before env lines
export const ECHO_MAX_BYTES = 256; // D-NO-LOSSY-CUT-2: a caller input echoed in a reply (intent, query, source) longer than this is named by position or id, so a pointer or head always fits OUTPUT_CAP
export const LABEL_PREVIEW_BYTES = 32; // D-LABEL-HANDLE-2: a label over ECHO_MAX_BYTES is shown as its handle, its byte size and this many bytes of its head
export const LABEL_PAGE_BYTES = 8192; // D-LABEL-HANDLE-2: ctx_search({queries:[], source:<handle>}) returns the stored label whole in pages of this many bytes
export const REPORT_SOURCE_LABEL = "ctx_doctor:report"; // D-NO-LOSSY-CUT-1: the full report is stored under this label when it is over REPORT_CAP
export const REPORT_REST_PREFIX = "Rows not shown here are stored in full. Read them with: "; // + moreLine(...) pointer
export const REPORT_POINTER = `ctx_search({queries:["FAIL","PASS","UNKNOWN"], source:${JSON.stringify(REPORT_SOURCE_LABEL)}})`; // every row holds one status word, so these three queries reach every stored row
export function DOCTOR_FAIL_LINE(host: string, check: string, cause: string, command: string): string {
  return `FAIL ${host}: ${check} — ${cause}. Fix: ${command}`; // ADR-0010 per-host FAIL string, impl/07 §4 step 2
}
export const DOCTOR_FIX_UPGRADE = "run ctx_upgrade"; // D1, D3, D4, D8 stale schema
export const D1_DEV_BUILD_DETAIL = "dev build: source checkout; release builds stamp the sha"; // D-DOCTOR-FIX-1 shorter row; // UNKNOWN: BUNDLE_SHA unset (D-M5-arch-5, D-DOCTOR-ISSUE-1 names the cause)
export const D1_UPDATE_DETAIL = "update available"; // WARN with the agent's own update command (D-R49-DOCTOR-1339-1; was FAIL in D-M5-arch-5)
// D-DOCTOR-D1-CAUSE-1: every D1 detail starts with the installed version and the short bundle sha, then names the exact cause.
export const D1_SHORT_SHA_LEN = 7;
export const D1_PACKAGE_FILE = "package.json"; // <bundleDir>/package.json holds the installed version (OUT_PACKAGE_JSON)
export function D1_PREFIX(version: string | undefined, sha: string): string {
  return `${version ?? "bundle"} (${sha.slice(0, D1_SHORT_SHA_LEN)})`;
}
// D-DOCTOR-D1-TAGS-1: D1 compares versions in the bundle's channel; `source` names where the latest version came from.
export const D1_SOURCE_NPM = "npm"; // the dist-tag of the channel: decides first
export const D1_SOURCE_TAGS = "GitHub tags"; // the highest v* tag of the channel: only when npm does not answer
export function D1_LATEST_PASS(tag: string, source: string): string { return `latest ${tag} on ${source}`; }
export function D1_LATEST_UPDATE(tag: string, source: string, latest: string): string { return `${D1_UPDATE_DETAIL}, ${tag} on ${source} is ${latest}`; }
export function D1_LATEST_AHEAD(tag: string, source: string, latest: string): string { return `ahead of ${tag} on ${source} (${latest})`; } // a dev build newer than any release: PASS
export const D1_NO_VERSION = "no version in package.json"; // UNKNOWN without a network call: no channel to ask about
export const D1_LATEST_UNKNOWN = "latest unknown";
export const D1_GIT_MISSING = "git not found on PATH";
export function D1_GIT_EXIT(code: number, stderrLine: string): string { return stderrLine === "" ? `git exit ${code}` : `git exit ${code}: ${stderrLine}`; }
export function D1_GIT_TIMEOUT(ms: number): string { return `git timed out after ${ms} ms`; }
export const D1_GIT_CANCEL = "git stopped by cancel";
export const D1_GIT_NO_START = "git did not start";
export function D1_GIT_NO_TAG(tag: string): string { return `git answered no ${tag} tag`; }
export function D1_NPM_TIMEOUT(ms: number): string { return `npm registry timed out after ${ms} ms`; }
export function D1_NPM_HTTP(status: number): string { return `npm registry answered HTTP ${status}`; }
export function D1_NPM_ERROR(cause: string): string { return `npm registry: ${cause}`; }
export function D1_NPM_NO_TAG(tag: string): string { return `npm registry answered no ${tag} version`; }
export const D1_CAUSE_JOIN = "; ";
export const GIT_LS_REMOTE_TAG_ARGS: readonly string[] = Object.freeze(["--tags", "--refs"]); // tag refs only, no peeled ^{} lines
export const RELEASE_TAG_PATTERN = "v*"; // release tags: v1.0.169, v2.0.0-next.32
export const RELEASE_TAG_REF_PREFIX = "refs/tags/v"; // ls-remote ref of a release tag; the rest is the version
export const D1_GIT_CHECK_FIX = `git ls-remote --tags --refs ${RELEASE_REPO_URL} "${RELEASE_TAG_PATTERN}"`; // UNKNOWN: check by hand
export const D1_NPM_CHECK_FIX = "npm view context-mode dist-tags"; // UNKNOWN with git missing: check by hand
// #1645 D-1645-NPM-REGISTRY-1: D1 asks the registry npm installs from: npm_config_registry, then `registry=` in the user
// .npmrc, then in the global npmrc (<prefix>/etc/npmrc); registry.npmjs.org when none sets one.
export const NPM_DEFAULT_REGISTRY = "https://registry.npmjs.org/";
export const D1_DIST_TAGS_PATH = "-/package/context-mode/dist-tags"; // {"latest":..,"next":..}, under the registry URL
export const D1_REGISTRY_URL = NPM_DEFAULT_REGISTRY + D1_DIST_TAGS_PATH;
export const NPMRC_FILE = ".npmrc";
export const NPM_GLOBAL_RC: readonly string[] = Object.freeze(["etc", "npmrc"]); // under the npm prefix
export const D1_NPM_CAUSE_HEAD = "npm registry"; // every npm cause starts with it; a configured registry adds its host after it
export function D1_SOURCE_NPM_AT(host: string): string { return `npm (${host})`; }
export const D1_PRERELEASE_SEP = "-"; // 2.0.0-next.26: the text after "-" up to "." is the dist-tag
export const D1_DEFAULT_TAG = "latest"; // a version with no prerelease part
export const GIT_LS_REMOTE = "ls-remote"; // git ls-remote --tags --refs <RELEASE_REPO_URL> v*
// #1328 D-NODE-OLD-1: one text for cli, server (ctx_doctor D2), hook and setup; errors.ts NODE_TOO_OLD is the same line.
// #1530 D-1530-NODE-FILE-1: the detail names the node file that runs; the fix names the steps that take effect (the server
// and the hooks run on the node first on PATH, and a running server keeps its node until the agent starts it again).
export const D2_NODE_FIX = `nvm install ${NODE_MIN.split(".")[0]}, or install it from https://nodejs.org; put it first on PATH, then restart the agent`;
export function D2_NODE_DETAIL(version: string, file: string): string { return `Context Mode needs Node ${NODE_MIN} or newer; you have ${version} (${file})`; }
export const D2_SQLITE_DETAIL = "node:sqlite failed to load";
export const D2_SQLITE_FIX = "run ctx_doctor";
export function D2_BUN_DETAIL(version: string): string { return `running under Bun ${version}`; }
export function D2_PATH_NODE_DETAIL(version: string, file: string): string { return `ctx_execute and the MCP server run on Node ${version} (${file})`; } // #1448
export const D3_PARTS = Object.freeze(["MCP entry", "hook entries", "hook timeout"] as const); // D3 names which of the 3 is wrong
export const D4_REASON_JOIN = "; ";
export const D5_CODEX_UNTRUSTED_DETAIL = "Codex hooks not trusted"; // DECISIONS-r9 R6, status UNKNOWN
export function D5_NO_FIXTURE_DETAIL(agent: string): string { return `no recorded fixture for ${agent}`; } // D-M5-arch-4
export const D5B_DETAIL = "both Claude Code hooks and VS Code chat.useClaudeHooks are active for this repo";
export const D5B_FIX = "disable chat.useClaudeHooks or the Claude Code hooks block";
// D-1494-OC119-BARE-NATIVE-1: OpenCode loads every plugin list entry; the native entry and our package dir load the hooks twice.
export function D5B_OPENCODE_DETAIL(file: string, entry: string): string { return `OpenCode loads context-mode twice: the native plugin entry and ${entry} in ${file}, so every hook fires twice`; }
export const D5B_OPENCODE_FIX = "run: context-mode setup (it keeps the native entry and drops the package dir entry)";
export const VSCODE_CLAUDE_HOOKS_SETTING = "chat.useClaudeHooks"; // D5b
export const VSCODE_SETTINGS_FILE = "settings.json"; // <repo>/.vscode/settings.json (D5b)
export const D6_UNKNOWN_DETAIL = "no clientInfo or protocolVersion on the request"; // UNKNOWN, never FAIL
export const D6_IN_PROCESS_DETAIL = "in-process plugin: this call ran inside the agent, no MCP session to read"; // PASS (D-R49-DOCTOR-1339-3)
export function D7_DETAIL(got: string): string { return `resolved project source ${got} does not match the host's actual cwd`; }
export const D7_FIX = "restart the agent in the correct directory";
export function D7_NO_PROJECT_DETAIL(kind: string): string { return `Project source ${kind} is missing`; } // D-1410-DOCTOR-NO-PROJECT-1
export const DOCTOR_NEEDS_PROJECT_DETAIL = "runs once the project resolves; D7 names the project source"; // D-1410-DOCTOR-NO-PROJECT-1
export function D8_STALE_SCHEMA_DETAIL(got: number, want: number): string { return `stale schema (v${got}, expected v${want})`; }
// D-1457-AFTER-REPLY-1 (#1457): only steps that index the existing rows are pending (v9 or v10 below v11). Every read works on that
// version, and the server (or the in-process journal) runs the step after its next ctx_* reply, so D8 is PASS with this line.
export function D8_INDEX_PENDING_DETAIL(got: number, want: number): string { return `index build pending (v${got}; built as v${want} after the next ctx_* reply)`; }
// D-1425-D8-NEWER-1 (#1425): user_version above SCHEMA_VERSION means a newer context-mode wrote the db and this copy is
// the older one (e.g. an npm global install next to the Codex plugin). The store never downgrades (impl/02 §184), so
// D8 names this copy; its own update or remove brings both copies to one version. The db stays as it is.
export interface DbSelf { bundleDir: string; version?: string; sha?: string; }
const selfLabel = (self: DbSelf): string => `${self.version === undefined ? "" : ` ${self.version}`}${self.sha === undefined ? "" : ` (${self.sha.slice(0, 7)})`}`;
export function D8_NEWER_SCHEMA_DETAIL(got: number, want: number, self?: DbSelf): string {
  const copy = self === undefined ? "this copy" : `this copy${selfLabel(self)} at ${self.bundleDir}`;
  return `context.db is v${got} from a newer context-mode; ${copy} reads v${want}, your data stays as it is`;
}
export function D8_NEWER_SCHEMA_FIX(self?: DbSelf): string {
  return `update or remove the older context-mode${self === undefined ? "" : ` at ${self.bundleDir}`} with its own install command, then restart the agent`;
}
export const D8_INTEGRITY_DETAIL = "integrity_check failed";
export const D8_INTEGRITY_FIX = "doctor will heal context.db on the next run";
export const D8_HEALED_LOSSLESS_DETAIL = "healed (lossless)";
export function D8_HEALED_RECREATE_DETAIL(ts: string): string { return `healed by recreate — old data kept at context.db.${ts}.bak`; }
export const INTEGRITY_OK = "ok"; // PRAGMA integrity_check single-row pass value
// D-1672-INTEGRITY-CHILD-1 (#1672, ops/integrity.ts): a store over this size is checked by a process of its own.
export const INTEGRITY_INLINE_MAX_BYTES = 128 * 1024 * 1024; // about 1.5 s of integrity_check in this process
export const INTEGRITY_WAIT_MS = 2_000; // what one ctx_doctor call waits for that process
export const INTEGRITY_POLL_MS = 50;
export const INTEGRITY_FRESH_MS = 600_000; // a result counts this long, so the next call reads it
export const INTEGRITY_RUN_MAX_MS = 3_600_000; // past this a pid in the file is another process's
export const INTEGRITY_FILE_NAME = "integrity.json"; // <projectDir>/integrity.json
export function D8_INTEGRITY_RUNNING_DETAIL(bytes: number): string {
  return `integrity_check of ${Math.round(bytes / 1e6)} MB runs in the background; call ctx_doctor again for its result`;
}
export const HEAL_BACKUP_SUFFIX = ".bak"; // <file>.<ts>.bak
// D-ORPHAN-WAL-1: context.db missing, its -wal/-shm left. D8 names each file and its size; the heal moves them whole
// into <projectDir>/orphan-<UTC stamp>/ and starts a new context.db. Nothing is deleted or cut (D-NO-TRUNCATE-1).
export interface OrphanFile { path: string; bytes: number; }
const orphanList = (files: readonly OrphanFile[]): string => files.map((f) => `${f.path} (${f.bytes} bytes)`).join(", ");
export const ORPHAN_DIR_PREFIX = "orphan-"; // <projectDir>/orphan-20261103T120102Z/
export function D8_ORPHAN_DETAIL(files: readonly OrphanFile[]): string { return `context.db is gone, its WAL files are still here: ${orphanList(files)}`; }
export const D8_ORPHAN_FIX = "run ctx_doctor once; it keeps these files in a dated folder and starts a new index";
export function D8_ORPHAN_HEALED_DETAIL(dir: string, moved: readonly OrphanFile[], dbPath: string): string {
  return `moved the WAL files of the missing context.db, whole and unchanged, to ${dir}: ${orphanList(moved)}; new index at ${dbPath}; the old WAL is kept there, to restore it put the original context.db back next to it`;
}
export const D8_ORPHAN_HEALED_FIX = "run ctx_doctor again; D8 then reads PASS";
export function D8_ORPHAN_MOVE_FAILED(detail: string, cause: string): string { return `${detail}; moving them aside failed: ${cause}`; }
// D-ORPHAN-WAL-1: ctx_doctor keeps its report when its own journal row cannot be written; this one line says so.
export const PURGE_TOOL_NAME = "ctx_purge"; // a purge asks for the store upkeep (D-1424-UPKEEP-1)
export const DOCTOR_TOOL_NAME = "ctx_doctor"; // the one tool whose reply survives a failed journal write
export const UPGRADE_TOOL_NAME = "ctx_upgrade"; // with ctx_doctor, an in-process call whose row open runs every step (D-1457-INPROC-DEFER-4)
export function JOURNAL_SKIPPED_LINE(cause: string): string { return `Journal row for this call skipped: ${cause}`; }
export function D9_INDEX_DETAIL(sources: number, chunks: number): string { return `${sources} sources, ${chunks} chunks indexed`; }

// Plugin root and git-checkout upgrade (impl/07 §1, §6; ADR-0010, ADR-0011).
export const PLUGIN_CACHE_DIR_NAME = "cache"; // ~/.claude/plugins/cache/<marketplace>/context-mode (HOST_CONFIG_DIR_NAME, HOST_PLUGINS_DIR_NAME)
export const PLUGIN_MARKETPLACE_NAME = "context-mode"; // ADR-0011 install: context-mode@context-mode
export const DATA_PLUGINS_DIR_NAME = "plugins"; // <DATA_ROOT>/plugins/<agent>/{current,<sha>}
export const PLUGIN_CURRENT_LINK = "current"; // symlink to the active version dir
export const PLUGIN_ROLLBACK_GENERATIONS = 1; // impl/07 §6 step 4d: one kept previous dir
export const RELEASE_SUMS_FILE = "SHA256SUMS"; // impl/07 §6 step 4b
export const GIT_REMOTE_NAME = "origin";
export const EXTENSIONS_DIR_NAME = "extensions"; // Gemini/Qwen: <agent home>/extensions/context-mode
// Agent home dir segments under $HOME (ADR-0011 table; impl/07 §3 `home`). VS Code is project scope (<project>/.vscode).
export const AGENT_HOME_DIR: Readonly<Record<AgentId, readonly string[]>> = Object.freeze({
  "claude-code": [".claude"], codex: [".codex"], gemini: [".gemini"], qwen: [".qwen"], "copilot-cli": [".copilot"],
  vscode: [".vscode"], kiro: [".kiro"], zcode: [".zcode"], pi: [".pi"], opencode: [".config", "opencode"],
  omp: [".omp"], // ADR-0026: OMP data and plugins live under ~/.omp
});
export const UPGRADE_RESTART_LINE = "restart needed"; // impl/07 §6 step 8
export const UPGRADE_HOST_AREA = "host update"; // impl/07 §6 step 4
export const UPGRADE_REMOVED = "removed"; // impl/07 §6 step 6
export const UPGRADE_DATA_KEPT = "user data kept (confirmDelete not set)"; // impl/07 uninstall step 4
export const UPGRADE_DEFAULT_MODE = "upgrade"; // A-T4
// ctx_upgrade change table and areas (impl/07 §6; DEVIATIONS D-M5-U1-1..4).
export const UPGRADE_MODES = Object.freeze(["upgrade", "uninstall"] as const); // A-T4 zod enum
export const UPGRADE_TABLE_HEADER = "| Area | Before | After |";
export const UPGRADE_TABLE_RULE = "|---|---|---|";
export const UPGRADE_PLUGIN_ROOT_AREA = "plugin root"; // step 0: resolvePluginRoot vs the running bundle dir
export const UPGRADE_SERVER_AREA = "server"; // uninstall step 1
export const UPGRADE_SERVER_RUNNING = "running";
export const UPGRADE_SERVER_STOPPED = "stopped after this reply";
export const UPGRADE_CACHE_AREA = "cache"; // uninstall step 2
export const UPGRADE_NOT_FOUND = "not found";
export const UPGRADE_DATA_AREA = "user data"; // uninstall step 4
export const UPGRADE_REPORT_ONLY = "report only: remove it by hand if you no longer use it"; // ADR-0011 report-not-remove rows
export const UPGRADE_STOP_DELAY_MS = 200; // uninstall: SIGTERM to self (server entry only) after the reply is written
export const UPGRADE_AREA_KEY_SEP = ": "; // area cell: <file>: <key path>
export const V1_KEY_PATH_SEP = "."; // V1Finding.path / HostConfigEdit.path segment separator
export const UPGRADE_GIT_TIMEOUT_MS = 120000; // release smoke: one git step
export const GIT_CLONE_ARGS = Object.freeze(["clone", "--depth", "1", "--branch"] as const); // + RELEASE_BRANCH, url, dir
export const GIT_HEAD_SHA_ARGS = Object.freeze(["rev-parse", "HEAD"] as const);
export const UPGRADE_FETCH_DIR_PREFIX = ".fetch-"; // <DATA_ROOT>/plugins/<agent>/.fetch-<pid> before rename to <sha>
export const SUMS_LINE_SEP = "  "; // SHA256SUMS line: "<hex>  <relative/path>" (impl/13 §4)
export const SUMS_HASH_ALGORITHM = "sha256";
export const UPGRADE_CONFIG_AREA = "host config"; // uninstall step 3 when no own entry exists
export const UPGRADE_OWN_ENTRY = "context-mode entry"; // uninstall step 3 "before" cell
export const UPGRADE_CACHE_BY_HAND = "remove the release dir by hand: its place is your choice"; // config-entry installs (D-M5-U1-3)
export const GIT_NO_PROMPT_ENV: Readonly<Record<string, string>> = Object.freeze({ GIT_TERMINAL_PROMPT: "0" }); // never wait on a credential prompt
// D-M7-CI-1: a git child gets core.autocrlf=false by env (argv stays as the spec), so clone bytes match SHA256SUMS.
export const GIT_NO_CRLF_ENV: Readonly<Record<string, string>> = Object.freeze({ GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.autocrlf", GIT_CONFIG_VALUE_0: "false" });
export const GIT_NOT_STARTED = "git did not start"; // FETCH_FAILED <code> when git is not on PATH
export const GIT_BIN = "git";
// D-VT-WINBASH-1: Windows shell languages resolve to Git Bash. Paths from the dir of git.exe, in order:
// <root>\cmd\git.exe and <root>\bin\git.exe -> ../bin/bash.exe; <root>\mingw64\bin\git.exe -> ../../bin/bash.exe.
export const WIN_SHELL_LANGS: readonly string[] = Object.freeze(["shell", "bash", "sh"]);
export const GIT_BASH_RELATIVE: readonly (readonly string[])[] = Object.freeze([["..", "bin", "bash.exe"], ["..", "..", "bin", "bash.exe"]]);
export const GIT_EXIT_LABEL = "git exit "; // FETCH_FAILED <code>: git exit <n>: <stderr>
export const UPGRADE_TRASH_SUFFIX = ".ctx-upgrade-removing"; // a removed path is renamed here first, deleted on commit (rollback)
// D-SEC-V1-ASIDE-1 (owner rule: never delete user data): an old v1 data dir is moved to <dir>UPGRADE_ASIDE_SUFFIX and kept
// after commit; a second run picks <dir>UPGRADE_ASIDE_SUFFIX-<n>, so an earlier copy stays too.
export const UPGRADE_ASIDE_SUFFIX = ".ctx-v1-old";
export const UPGRADE_MOVED_ASIDE = "moved aside to "; // + the kept path, the After cell of a data dir row
// D-SEC-PERSIST-1: Claude Code keeps a large tool output at <claude dir>/projects/<project>/<session>/tool-results/<file>.
// The hook reads such a file only at exactly that place for its own session, and only up to this many bytes.
export const CLAUDE_TOOL_RESULTS_DIR_NAME = "tool-results";
export const PERSISTED_OUTPUT_MAX_BYTES = 16 * 1024 * 1024;
export const TABLE_ROW_START = "| ";
export const TABLE_CELL_SEP = " | ";
export const TABLE_ROW_END = " |";
export const TABLE_PIPE = "|";
export const TABLE_PIPE_ESCAPED = "\\|";
export const TOML_TABLE_OPEN = "[";
export const TOML_TABLE_CLOSE = "]";
// Wave-2 split files under src/core/ops/ (size rule; DEVIATIONS D-M5-U1-6). tools/doctor.ts and tools/upgrade.ts
// stay thin handlers that call these.
export const OPS_SPLIT_FILES = Object.freeze([
  "doctor-env.ts", "doctor-config.ts", "doctor-hook.ts", "doctor-db.ts", "doctor-heal.ts",
  "verify-sums.ts", "plugin-swap.ts", "host-write.ts", "v1-remove.ts", "uninstall.ts",
] as const);
// doctor-env.ts: D1 version, D2 Node and node:sqlite, D6 MCP (impl/07 §5).
export const SQLITE_MODULE = "node:sqlite"; // D2: await import(SQLITE_MODULE)
export const NODE_VERSION_PREFIX = "v"; // process.version "v24.15.0" -> compare "24.15.0" with NODE_MIN
export const NODE_VERSION_SEP = "."; // major.minor.patch, compared as numbers
export const LS_REMOTE_FIELD_SEP = "\t"; // git ls-remote line: "<sha>\t<ref>"
export const GIT_SHA_HEX_LEN = 40; // a full commit sha (the first field of a D1 ls-remote tag line)
export const DOCTOR_GIT_TIMEOUT_MS = 10000; // D1: the npm registry read, and git ls-remote --tags after an npm failure (each); a timeout is UNKNOWN
export const DOCTOR_PASS_DETAIL = "ok"; // detail of a PASS row with nothing more to say
// doctor-config.ts: D3 host config, D4 old entries, D7 project (impl/07 §5).
export const D3_PART_JOIN = ", ";
export function D3_DETAIL(parts: readonly string[]): string { return `wrong: ${parts.join(D3_PART_JOIN)}`; }
// D-DOC-D3-SCOPE-1: two or more live installs and none is the one Claude Code runs for this project.
export function D3_ROOT_DETAIL(paths: readonly string[]): string { return `pick one install for this project: ${paths.join(D3_PART_JOIN)}`; }
// D-UNSUPPORTED-HOSTS-1 (owner: "Sadece Antigravity icin degil desteklemediklerimize desteklemiyoruz diye desin"; #1340 first case).
// Hosts that 1.x supported and 2.0 does not. Every field comes from v1.0.169 (src/adapters/client-map.ts, detect.ts), not a guess.
// clientNames: MCP clientInfo.name, lower case. envVars: set by the host itself. pluginPaths: dir segments a plugin bundle sits in.
// configDirs: the host's home dirs (data for the docs; a dir alone never proves the host runs, so detection ignores it).
export interface UnsupportedHost { id: string; name: string; clientNames: readonly string[]; envVars: readonly string[]; pluginPaths: readonly (readonly string[])[]; configDirs: readonly string[]; binaries: readonly string[]; source: string; }
const unsupported = (h: UnsupportedHost): UnsupportedHost => Object.freeze(h);
export const UNSUPPORTED_HOSTS: readonly UnsupportedHost[] = Object.freeze([
  unsupported({ id: "antigravity", name: "Antigravity", clientNames: ["antigravity", "antigravity-client", "antigravity-cli", "agy"], envVars: ["ANTIGRAVITY_CLI_ALIAS"],
    pluginPaths: [[".gemini", "config", "plugins"], [".gemini", "antigravity", "plugins"], [".gemini", "antigravity-cli", "plugins"], [".gemini", "antigravity-ide", "plugins"]],
    configDirs: [".gemini/antigravity", ".gemini/antigravity-cli", ".gemini/config"], binaries: ["agy"], source: "v1.0.169:src/adapters/client-map.ts:15-17; detect.ts:156,481-483; #1340" }),
  unsupported({ id: "cursor", name: "Cursor", clientNames: ["cursor-vscode"], envVars: ["CURSOR_TRACE_ID", "CURSOR_CLI", "CURSOR_CWD"],
    pluginPaths: [], configDirs: [".cursor"], binaries: [], source: "v1.0.169:src/adapters/client-map.ts:18; detect.ts:163-165,584" }),
  unsupported({ id: "openclaw", name: "OpenClaw", clientNames: [], envVars: [],
    pluginPaths: [], configDirs: [".openclaw"], binaries: [], source: "v1.0.169:src/adapters/detect.ts:252,575 (the runtime sets no env var)" }),
  unsupported({ id: "kimi", name: "Kimi Code", clientNames: ["kimi-code", "kimi"], envVars: [],
    pluginPaths: [], configDirs: [".kimi-code"], binaries: ["kimi"], source: "v1.0.169:src/adapters/client-map.ts:42-44; detect.ts:567; adapters/kimi/index.ts:127" }),
  unsupported({ id: "kilo", name: "Kilo Code", clientNames: ["kilo code"], envVars: ["KILO", "KILO_PID"],
    pluginPaths: [], configDirs: [".config/kilo"], binaries: [], source: "v1.0.169:src/adapters/client-map.ts:28; detect.ts:170-171,592" }),
  unsupported({ id: "zed", name: "Zed", clientNames: ["zed"], envVars: ["ZED_SESSION_ID", "ZED_TERM"],
    pluginPaths: [], configDirs: [".config/zed"], binaries: [], source: "v1.0.169:src/adapters/client-map.ts:38-39; detect.ts:189-190,616" }),
  unsupported({ id: "jetbrains-copilot", name: "JetBrains Copilot", clientNames: ["jetbrains client", "intellij idea", "pycharm"], envVars: ["IDEA_INITIAL_DIRECTORY"],
    pluginPaths: [], configDirs: [".config/JetBrains"], binaries: [], source: "v1.0.169:src/adapters/client-map.ts:23-25; detect.ts:213,600" }),
]);
export const SUPPORTED_AGENTS_DOCS_URL = "https://github.com/mksglu/context-mode/blob/main/docs/install/README.md";
export const D3_ROOT_FIX_JOIN = " or ";
export function D3_ROOT_FIX(installs: readonly { key: string; scope: string }[]): string {
  return `remove the extra install: ${installs.map((i) => `claude plugin uninstall ${i.key} --scope ${i.scope}`).join(D3_ROOT_FIX_JOIN)}`;
}
// doctor-config.ts D3 hook entries (DEVIATIONS D-M5-D2-1..3): where each agent's own hook entries live and their
// shape (impl/10 §1.5 table, build/manifests.ts HOOK_SHAPES). root: "plugin" = resolvePluginRoot, "home" = $HOME,
// "project" = the repo worktree. null = in-process agent, no hook file.
export const HOOK_HOST_FILE: Readonly<Record<AgentId, {
  root: "plugin" | "home" | "project"; file: readonly string[]; key: readonly string[];
  shape: "nested" | "flat" | "kiro" | "zcode"; timeoutKey: string; matcher: boolean;
} | null>> = Object.freeze({
  "claude-code": { root: "plugin", file: ["hooks", "claude-code.json"], key: ["hooks"], shape: "nested", timeoutKey: "timeout", matcher: true },
  codex: { root: "home", file: [".codex", "hooks.json"], key: ["hooks"], shape: "nested", timeoutKey: "timeout", matcher: true },
  gemini: { root: "plugin", file: ["hooks", "hooks.json"], key: ["hooks"], shape: "nested", timeoutKey: "timeout", matcher: false },
  qwen: { root: "plugin", file: ["hooks", "qwen.json"], key: ["hooks"], shape: "nested", timeoutKey: "timeout", matcher: true },
  "copilot-cli": { root: "home", file: [".copilot", "hooks", "context-mode.json"], key: ["hooks"], shape: "flat", timeoutKey: "timeoutSec", matcher: false },
  vscode: { root: "home", file: [".copilot", "hooks", "context-mode-vscode.json"], key: ["hooks"], shape: "flat", timeoutKey: "timeout", matcher: false },
  kiro: { root: "home", file: [".kiro", "hooks", "context-mode.json"], key: ["hooks"], shape: "kiro", timeoutKey: "timeout", matcher: false },
  zcode: { root: "home", file: [".zcode", "cli", "config.json"], key: ["hooks", "events"], shape: "zcode", timeoutKey: "timeoutMs", matcher: true },
  pi: null,
  opencode: null,
  omp: null, // ADR-0026: in-process, no hook file
});
export const TOOL_HOOK_EVENTS: readonly string[] = Object.freeze(["PreToolUse", "PostToolUse"]); // canonical events that carry the matcher
export const HOOK_MATCHER_FIELD = "matcher";
export const KIRO_TRIGGER_FIELD = "trigger";
// impl/10 §1.5 kiro row + D-HF-KIRO-SHELL-1: one tool-event entry per [matcher, name tag]: own MCP tools (@mcp)
// and the native shell tool (Kiro CLI V3 docs hooks-migration, 2026-10-10: matcher "shell" = execute_bash).
export const KIRO_TOOL_MATCHERS: readonly (readonly [matcher: string, tag: string])[] = Object.freeze([["@mcp", "mcp"], ["shell", "shell"]] as const);
export const KIRO_ACTION_FIELD = "action";
export const HOOK_COMMAND_FIELD = "command";
// D-1555-EXEC-FORM-1 (#1555): Claude Code exec form, "command" is the executable and "args" the argument vector (no shell).
export const HOOK_ARGS_FIELD = "args";
export const HOOK_GROUP_HOOKS_FIELD = "hooks"; // nested shape: {matcher, hooks:[{command, timeout}]}
export const HOOK_COMMAND_SEP = " "; // hook command: node <dir>/hook.mjs --agent <id>
export const SHELL_QUOTE = '"'; // claude-code quotes "${CLAUDE_PLUGIN_ROOT}/hook.mjs"
// Matcher composed from the row as text, same rule as build/manifests.ts buildMatcher (D-M5-arch-3); src/ never runs it.
export const MATCHER_OPEN = "^(";
export const MATCHER_CLOSE = ")$";
export const MATCHER_ALT = "|";
export const MCP_ANY_MATCH = "mcp__.*"; // D-M2-MCP-1: PostToolUse matcher alternative on rows with a replace channel
export const POST_TOOL_USE = "PostToolUse";
export const MATCHER_ANY = ".*"; // OWN_TOOL_PREFIX + MATCHER_ANY = "ctx_.*"
export const REGEX_SPECIAL_CHARS = ".*+?^${}()|[]\\";
export const REGEX_ESCAPE = "\\";
export const CODEX_FEATURES_HOOKS_KEY = Object.freeze(["features", "hooks"] as const); // no key = Codex default hooks=true (#1152)
// doctor-hook.ts: D5 round trip, D5b double-fire (impl/07 §5).
export const D5_SHAPE_DETAIL = "hook output is not the agent's native shape";
// D-D5-READ-SHAPE-1 (#1304): the PostToolUse Read probe got an updatedToolOutput that is not Read's own output object.
// D-R41-READ-OFFSET-1 (#1314): the PostToolUse probe of a bounded Read (offset/limit) got a replace instead of the lines.
export const D5_READ_RANGE_DETAIL = "PostToolUse Read with offset/limit over the replace trigger came back replaced: a bounded Read must reach the model whole";
// D-R48-OWN-FILE-1 (#1326): a PreToolUse Read of a skill reference over the one-read limit under the agent's own config dir.
export const D5_READ_OWN_DETAIL = "PreToolUse Read of a skill file over the one-read limit under the agent's own config dir came back denied: skill and rule files must reach the model whole (#1326)";
export const D5_READ_MEDIA_DETAIL = "PreToolUse Read of a PNG over the one-read limit came back denied: an image Read must reach the model as an image block (#1321)";
export const D5_READ_SHAPE_DETAIL = "PostToolUse Read replace is not Read's output shape {type:\"text\", file:{filePath, content, numLines, startLine, totalLines}}: Claude Code drops it and shows a hook warning";
// #1350: the hook-cost bound is max(HOOK_P95_MS, D5_BARE_SHARE x the fastest bare node start). HOOK_P95_MS was set where node
// starts in ~40 ms (GS6); on a machine where node starts in 600 ms the same hook costs more ms, not a larger share.
export const D5_BARE_SHARE = 0.5;
export function D5_SLOW_DETAIL(ms: number, bound: number = HOOK_P95_MS): string { return `hook round trip took ${ms} ms over bare node, over ${bound} ms`; }
export function D5_SLOW_START_DETAIL(ms: number, bare: number, bound: number): string {
  return `hook adds ${ms} ms to a ${bare} ms node start, inside ${bound} ms (half a start): node starts slowly on this machine`;
}
// #1350: OpenCode, Pi and OMP run hooks inside the host process; D5 checks the shape, a tool call pays no node start.
export const D5_IN_PROCESS_DETAIL = "native shape ok; hooks run inside the host process, so a tool call pays no node start";
// D-1323-CODEX-STOP-1 (#1323): the Codex Stop probe (rust-v0.166.0 stop.command.input) failed or wrote a hook-errors.log line.
export const D5_STOP_DETAIL = "Codex Stop event: the hook did not give an empty or Codex Stop reply, or it logged a hook error";
export const D5_FIX = "run ctx_upgrade"; // a broken hook entry is a broken install
// doctor-db.ts: D8 checks, D9 counts, D10 mode (impl/07 §5).
export const PRAGMA_INTEGRITY_CHECK = "PRAGMA integrity_check";
export function D10_DETAIL(mode: string): string { return `enforcement mode: ${mode}`; }
// D-1331-OC-PERM-1 (#1331): D10 also reports whether the host permission check runs before each ctx_* tool.
export function D10_PERMISSION_DETAIL(mode: string): string { return `enforcement mode: ${mode}; OpenCode permission rules apply to ctx_* tools`; }
export const D10_PERMISSION_MISSING_DETAIL = "this OpenCode build gives plugins no permission check (ctx.permission.assert), so ctx_* tools cannot follow OpenCode permission rules";
export const D10_PERMISSION_FIX = "opencode upgrade";
// D-1470-SETTINGS-SKIP-1 (#1470): Claude Code settings files whose permission rules the hook skips; the files that parse apply.
export function D10_RULES_SKIPPED_DETAIL(mode: string, files: readonly string[], othersApply: boolean): string {
  const which = files.join(", ");
  return othersApply
    ? `enforcement mode: ${mode}; your permission rules apply from the other Claude Code settings files; the rules in ${which} apply once it is valid settings JSON`
    : `enforcement mode: ${mode}; your permission rules apply once ${which} is valid settings JSON`;
}
export function D10_RULES_SKIPPED_FIX(files: readonly string[]): string {
  return `make ${files.join(", ")} valid JSON, with permissions.deny and permissions.ask as lists of strings`;
}
// D-1331-OC-PERM-1: the action names the OpenCode built-in tools assert (2.x: core chunks shell/read/webfetch tools; 1.x: "bash").
export const OC_SHELL_ACTION = "shell";
export const OC_LEGACY_SHELL_ACTION = "bash";
export const OC_READ_ACTION = "read";
export const OC_WEBFETCH_ACTION = "webfetch";
export const OC_ANY_RESOURCE = "*";
// D11 shell (D-VT-WINBASH-1).
export const D11_WIN_DETAIL = "Git Bash not found"; export const D11_WIN_FIX = "install Git for Windows";
export const D11_POSIX_DETAIL = "no sh on PATH"; export const D11_POSIX_FIX = "install sh or add it to PATH";
export function D11_PASS_DETAIL(shell: string, win: boolean): string { return `${win ? "Git Bash" : "sh"}: ${shell}`; }
// D-1373-STAT-1: a sandbox language whose PATH candidates exist but cannot be read (Windows Store app alias: EACCES).
export function D11_RUNTIME_DETAIL(lang: string, unreadable: readonly string[]): string { return `${lang} not found, unreadable on PATH: ${unreadable.join(", ")}`; }
export function D11_RUNTIME_FIX(lang: string): string { return `install ${lang}, or turn off its app alias and PATH entry that cannot be read`; }
// doctor-heal.ts: D8 heal (impl/07 §5 step 7). Order: main file, then WAL, then SHM.
export const DB_SIBLING_SUFFIXES = Object.freeze(["", DB_WAL_SUFFIX, DB_SHM_SUFFIX] as const);
export const HEAL_TMP_SUFFIX = ".heal"; // VACUUM INTO <context.db>.heal, then rename over context.db
export const HEAL_TS_SEP = "."; // context.db.<ts>.bak
// verify-sums.ts: SHA256SUMS (impl/07 §6 step 4b, impl/13 §4).
export const SUMS_LINE_END = "\n";
export const HASH_ENCODING = "hex";
// plugin-swap.ts: atomic `current` swap (impl/07 §6 step 4c-4d).
export const PLUGIN_LINK_TMP_SUFFIX = ".swap"; // symlink current.swap -> <sha>, then rename it to current
export const PLUGIN_LINK_OLD_SUFFIX = ".old"; // current is renamed to current.old first (Windows: no rename over a dir link)
export const PLUGIN_LINK_TYPE = "dir"; // fs.symlink type on POSIX: relative <sha> target
export const PLUGIN_LINK_TYPE_WIN32 = "junction"; // on win32 a dir symlink needs admin or Developer Mode (EPERM); a junction needs neither, absolute target (D-WIN-JUNCTION-1)
// uninstall.ts: stop marker read by the owning server (impl/07 uninstall step 1, impl/02 §7).
export const OWNER_STOP_EXT = ".stop"; // <projectDir>/owners/<serverId>.stop next to <serverId>.pid
export const UPGRADE_DATA_DELETED = "user data deleted"; // uninstall step 4 with confirmDelete
// D-R44-UPGRADE-NATIVE-1 (#1309, host audit pi-2 qwen-1 codex-2): ctx_upgrade prints each agent's own update command.
// No agent clones a branch: the agent's own updater (or npm for the setup-route agents) fetches the latest release.
export const UPGRADE_HOST_COMMAND: Readonly<Record<AgentId, string>> = Object.freeze({
  "claude-code": "claude plugin marketplace update context-mode && claude plugin update context-mode@context-mode",
  codex: "codex plugin marketplace upgrade context-mode && context-mode setup --agents codex", // #1599: setup writes the hook trust Codex asks again
  gemini: "gemini extensions update context-mode",
  qwen: "qwen extensions update context-mode",
  pi: "pi update --extensions",
  omp: "omp plugin upgrade context-mode", // ADR-0026 decision 4: OMP native update
  opencode: "opencode plugin update",
  "copilot-cli": "npm i -g context-mode && context-mode setup --agents copilot-cli",
  vscode: "npm i -g context-mode && context-mode setup --agents vscode",
  kiro: "npm i -g context-mode && context-mode setup --agents kiro",
  zcode: "zcode plugins update context-mode@context-mode", // #1598: the marketplace plugin ZCode loads
});
/** #1598 #1599: the npm route of an agent whose table entry is its plugin update (a bundle in no plugins/cache dir). */
export const NPM_ROUTE_UPDATE = (agent: string): string => `npm i -g context-mode && context-mode setup --agents ${agent}`;
/** #1598 #1599: the agents whose update command follows the running bundle: plugin cache, else the npm route. */
export const PLUGIN_ROUTE_AGENTS: ReadonlySet<string> = new Set(["codex", "zcode"]);
// D-RELEASE-COMMENT-CLI-1: the update of the context-mode CLI itself (setup, doctor and their issue reports run from it).
export const CLI_UPDATE_COMMAND = "npm i -g context-mode";
// D-1482-OC1-UPDATE-1 (#1482): OpenCode 1.19 (opencode-ai 1.19.6) updates a plugin with `plugin <module> --global --force`;
// its `plugin update` installs the npm package `update`. The 1.19 loader calls `server`, so the entry knows the line.
export const OPENCODE1_UPDATE_COMMAND = "opencode plugin context-mode --global --force";
// D-1549-OC1-INSTALL-1 (#1549): OpenCode 1.19 installs a plugin with `plugin <module> --global`; it has no `plugin add`.
export const OPENCODE1_INSTALL_COMMAND = "opencode plugin context-mode --global";
// Old install forms, kept so uninstall and doctor still find and remove them (ADR-0011 Pi and OpenCode rows).
export const PI_GIT_PACKAGE = "git:github.com/mksglu/context-mode@release"; // old Pi git entry (uninstall removes it)
export const OPENCODE_GIT_SPEC = "git+https://github.com/mksglu/context-mode.git#release"; // old OpenCode git entry (uninstall removes it)

// v1 footprint names (ADR-0011 "v1 cleanup"; impl/07 §3). Script names are the v1 hooks/**/*.mjs event scripts.
export const V1_SCRIPT_NAMES = Object.freeze([
  "afteragentresponse.mjs", "aftermodel.mjs", "aftertool.mjs", "agentspawn.mjs", "beforeagent.mjs", "beforetool.mjs",
  "posttooluse.mjs", "precompact.mjs", "precompress.mjs", "pretooluse.mjs", "sessionend.mjs", "sessionstart.mjs",
  "stop.mjs", "userpromptsubmit.mjs",
] as const);
export const V1_HOOK_COMMAND = "context-mode hook";
export const V1_CODEX_HOOK_COMMAND = "context-mode hook codex";
export const V1_CODEX_HOOKS_DIR = Object.freeze(["hooks", "codex"] as const); // path segments of hooks/codex/<event>.mjs
// #1364 D-1364-CODEX-V1-SCRIPT-1: the only scripts v1.0.169 shipped under hooks/codex/ and wrote into hooks.json
// (v1 src/adapters/codex/index.ts LEGACY_HOOK_PATH_SUFFIXES). Any other .mjs there is the user's own hook.
export const V1_CODEX_SCRIPT_NAMES = Object.freeze([
  "pretooluse.mjs", "posttooluse.mjs", "sessionstart.mjs", "precompact.mjs", "userpromptsubmit.mjs", "stop.mjs",
] as const);
export const V1_CACHE_HEAL_NAME = "context-mode-cache-heal"; // hooks/context-mode-cache-heal.{mjs,sh}
export const V1_CACHE_HEAL_EXTS = Object.freeze([".mjs", ".sh"] as const);
export const V1_STATUSLINE_COMMAND = "context-mode statusline"; // report only, never removed
export const V1_PI_PACKAGE = "npm:context-mode";
// D-R38-PI-D4-1: Pi's managed npm dir <agentDir>/npm/node_modules/<name> (package-manager.js getManagedNpmInstallPath).
export const PI_NPM_DIR = "npm";
// #1506 D-1506-PI-NPM-UPDATE-1: pi's own update for that one npm package. Setup runs it on a 1.x npm dir; doctor names it.
export const PI_NPM_UPDATE_ARGS: readonly string[] = Object.freeze(["update", V1_PI_PACKAGE]);
export const PI_NODE_MODULES_DIR = "node_modules";
export const PI_PACKAGE_JSON_FILE = "package.json";
export const PI_LIST_COMMAND = "pi list"; // D-R38-PI-CMD-1: Pi's own command that lists installed packages
// ADR-0026 decision 7 (D-OMP-DOCTOR-1): OMP's own plugin verbs and the host-limit info lines of the support matrix.
export const OMP_LIST_COMMAND = "omp plugin list";
export const OMP_ENABLE_COMMAND = "omp plugin enable context-mode";
// #1574 D-1574-OMP-MARKET-1: the Marketplace route (`omp plugin marketplace add mksglu/context-mode`): catalog
// context-mode, plugin context-mode. OMP's install verb takes plugin@catalog for a Marketplace plugin.
export const OMP_MARKET_ID = "context-mode@context-mode";
export const OMP_MARKET_INSTALL = "omp plugin install " + OMP_MARKET_ID;
export const OMP_MIN_VERSION = "14.7.0"; // first OMP with systemPrompt: string[] (ADR-0026 decision 15)
export const OMP_FLOOR_INFO = (v: string): string => `OMP ${v} is older than the tested floor ${OMP_MIN_VERSION}. Update it with: omp update`;
export const OMP_CONTENT_INFO = "OMP keeps tool output in content; context-mode writes its notes there.";
export const OMP_PRINT_MODE_INFO = "Print mode sends no prompt event. Use omp or omp --mode rpc to keep prompts.";
export const OMP_SCRIPTS_INFO = "Add < /dev/null in scripts.";
export const OMP_IMPORT_INFO = (claude: string, mcp: string): string =>
  `OMP also imports context-mode from ${claude}. To run it once, add "context-mode" to disabledServers in ${mcp}.`;
// D-REPLACE-TRIGGER-CONST-1: the doctor info line when the retired CTX_REPLACE_TRIGGER_BYTES is still set (`where` is a
// settings file path or "the process env"). Positive wording; never a WARN or FAIL row.
export const REPLACE_TRIGGER_RETIRED_INFO = (where: string): string =>
  `${REPLACE_TRIGGER_ENV} in ${where} is no longer read: context-mode stores every tool output over ${REPLACE_TRIGGER_BYTES} B whole and ctx_search reads it back. You can remove that line from ${where}.`;
export const PI_CURRENT_MAJOR = 2; // an installed context-mode at this major or later is the current Pi package
export const V1_OPENCODE_PLUGIN_SPEC = "context-mode"; // bare npm spec in .plugin[]
// D-1494-OC119-BARE-NATIVE-1: OpenCode 1.19 loads the bare entry as context-mode@latest from its package cache,
// <cache>/packages/context-mode@latest/node_modules/context-mode, and keeps what that cache holds.
export const OPENCODE_CACHE_PACKAGES_DIR = "packages";
export const OPENCODE_CACHE_HOME_SEGS = Object.freeze([".cache"] as const); // xdg-basedir: $XDG_CACHE_HOME, else <home>/.cache
export const V1_TMP_PREFIX = "context-mode-"; // <os tmp>/context-mode-*
export const V1_TOML_SECTION_ROOT = "mcp_servers"; // codex config.toml: v1 wrote [mcp_servers.context-mode] and its .tools.* tables (D-DOC-RT-1)
export const V1_HOOKS_DIR_NAME = "hooks";
export const SETTINGS_FILE = "settings.json"; // claude-code, gemini, qwen; pi under agent/
export const CLAUDE_USER_CONFIG_FILE = ".claude.json"; // $HOME/.claude.json
export const HOOKS_JSON_FILE = "hooks.json"; // codex, zcode cli/
export const CLAUDE_CONFIG_DIR_ENV = "CLAUDE_CONFIG_DIR"; // D-WF-CC-CONFIG-1: Claude Code user dir override (default ~/.claude)
// D-SEC-RULE-FILES-1 (H1): Claude Code managed settings, per OS (code.claude.com/docs/en/settings "Settings files"): the
// file, then every *.json of the drop-in dir in name order, read before every other settings file. Host facts, not tunables.
export const MANAGED_SETTINGS_DIRS: Readonly<Record<"darwin" | "win32" | "linux", string>> = Object.freeze({
  darwin: "/Library/Application Support/ClaudeCode", win32: "C:\\Program Files\\ClaudeCode", linux: "/etc/claude-code",
});
export const MANAGED_SETTINGS_FILE = "managed-settings.json";
export const MANAGED_SETTINGS_DROPIN_DIR = "managed-settings.d";
// D-SEC-READ-MATCH-1: the most link hops a Read rule check follows (the Linux ELOOP bound; a real chain never gets near it).
// D-SEC-TOOL-RULES-1 (M1): the hook asked the user about one own-tool call that hits an ask rule; the tool runs that call
// (by the host's call id) once. A grant the tool never took (the user said no) is dropped after ASK_GRANT_TTL_MS.
export const ASK_GRANTS_DIR = "ask-grants"; // <projectDir>/ask-grants/<sha256 of the call id>
export const ASK_GRANT_TTL_MS = 600_000;
export const USER_ASK_REFUSED_SUFFIX = ": it runs only after your host asks you about this call. Run it again from a session where the context-mode hook runs, or remove the rule.";
export const MAX_PARSED_RULES = 256; // user-deny parsePattern cache; cleared when full
export const MAX_LINK_HOPS = 40;
// D-SEC-SHELL-1 (M2): bash's $'...' escapes (bash(1) QUOTING): hex digits per escape letter, octal digits, \cX mask.
export const ANSI_HEX_DIGITS: Readonly<Record<string, number>> = Object.freeze({ x: 2, u: 4, U: 8 });
export const ANSI_OCTAL_DIGITS = 3;
export const ANSI_CTRL_MASK = 0x1f;
export const BYTE_MASK = 0xff;
export const HEX_RADIX = 16;
export const OCTAL_RADIX = 8;
export const MAX_CODE_POINT = 0x10ffff;
export const MANAGED_SETTINGS_DIR_ENV = "CM_MANAGED_SETTINGS_DIR"; // test seam: one more managed dir, read after the OS one; it can only add rules
export const SETUP_BACKUP_DIR_NAME = "backups"; // <data root>/backups/<run id>/manifest.json: one setup run (setup/engine.ts Run)
export const SETUP_MANIFEST_FILE = "manifest.json"; // #1327 D-1327-CODEX-ENV-1: the doctor reads which Codex config.toml setup wrote
export const CODEX_HOME_ENV = "CODEX_HOME"; // D-N6-CODEX-HOME-2: Codex reads config.toml and hooks.json from here (default ~/.codex)
export const COPILOT_HOME_ENV = "COPILOT_HOME"; // D-WIN-COPILOT-HOME-1: Copilot CLI replaces ~/.copilot as a whole with it (hooks/, skills/)
// #1664 #1665 D-1664-COPILOT-MARKET-D3-1: Copilot CLI 1.0.129 copies a Marketplace plugin to <copilot dir>/installed-plugins/
// <marketplace>/<plugin> (a direct install: <marketplace> = _direct) and records it in <copilot dir>/config.json (JSONC).
export const COPILOT_STATE_FILE = "config.json";
export const COPILOT_INSTALLED_KEY = "installedPlugins"; // [{ name, marketplace, cache_path, enabled }]
export const COPILOT_INSTALLED_DIR = "installed-plugins";
export const COPILOT_DIRECT_DIR = "_direct";
export const COPILOT_PLUGIN_SUBDIR = "plugin"; // <plugin>/.github/plugin/{plugin,hooks}.json (D-1646-COPILOT-MARKET-1)
export const COPILOT_PLUGIN_MANIFEST = "plugin.json";
// #1679 D-1679-CODEX-ACTIVE-1: the cache version dir Codex loads before any other (codex-rs DEFAULT_PLUGIN_VERSION).
export const CODEX_LOCAL_PLUGIN_VERSION = "local";
// Copilot's own verbs (1.0.129 --help): refresh the catalog, then update the plugin; npm + setup adds a second, standalone install.
export const COPILOT_MARKET_UPDATE = `copilot plugin marketplace update ${PLUGIN_MARKETPLACE_NAME} && copilot plugin update ${SERVER_KEY}@${PLUGIN_MARKETPLACE_NAME}`;
export const COPILOT_SESSION_CWD_ENV = "COPILOT_SESSION_CWD"; // D-1646-COPILOT-SESSION-CWD-1: the session folder Copilot CLI (1.0.129) gives a plugin server it starts in the plugin dir
export const GEMINI_CLI_HOME_ENV = "GEMINI_CLI_HOME"; // D-R38-GEMINI-HOME-1: gemini-cli homedir() reads it before os.homedir(); <it>/.gemini holds settings.json and extensions/
export const KIRO_HOME_ENV = "KIRO_HOME"; // D-WIN-KIRO-HOME-1: Kiro CLI V3 global dir override (hooks/, settings/mcp.json, skills/, agents/); default ~/.kiro
export const OPENCODE_CONFIG_DIR_ENV = "OPENCODE_CONFIG_DIR"; // D-WIN-OPENCODE-DIR-1: OpenCode custom config dir (opencode.json, skills/)
export const APPDATA_ENV = "APPDATA"; // D-WIN-VSCODE-MCP-1: Windows roaming app data; VS Code keeps its user dir under it
export const VSCODE_USER_DIR_SEGMENTS = Object.freeze(["Code", "User"] as const); // D-WIN-VSCODE-MCP-1: <app data>/Code/User/{mcp.json,settings.json}
export const XDG_CONFIG_HOME_ENV = "XDG_CONFIG_HOME"; // D-WIN-OPENCODE-DIR-1: OpenCode takes its global dir from xdg-basedir: $XDG_CONFIG_HOME/opencode, else ~/.config/opencode
export const XDG_CACHE_HOME_ENV = "XDG_CACHE_HOME"; // D-1494-OC119-BARE-NATIVE-1: OpenCode keeps its package cache in $XDG_CACHE_HOME/opencode, else ~/.cache/opencode
export const XDG_DATA_HOME_ENV = "XDG_DATA_HOME"; // #1415 D-OMP-STORE-PATH-1: OMP keeps its plugin store in $XDG_DATA_HOME/omp/plugins once $XDG_DATA_HOME/omp exists (linux, darwin)
export const PI_CONFIG_DIR_ENV = "PI_CONFIG_DIR"; // #1415 D-OMP-STORE-PATH-1: OMP config root <home>/<it>, default <home>/.omp; a path only, never the agent id
export const OMP_APP_DIR = "omp"; // #1415 D-OMP-STORE-PATH-1: OMP APP_NAME, the dir under $XDG_DATA_HOME
export const OMP_PLUGINS_DIR = "plugins"; // ADR-0026 decision 7: <OMP data root>/plugins holds omp-plugins.lock.json and package.json
export const CONFIG_TOML_FILE = "config.toml"; // codex
export const CONFIG_JSON_FILE = "config.json"; // zcode cli/
export const ZCODE_CLI_DIR = "cli";
export const OWN_HOOK_FILE = "context-mode.json"; // copilot-cli ~/.copilot/hooks/ (vscode: context-mode-vscode.json, same dir)
export const GITHUB_DIR_NAME = ".github";
export const VSCODE_DIR_NAME = ".vscode";
export const VSCODE_MCP_FILE = "mcp.json";
export const KIRO_AGENT_FILE = Object.freeze(["agents", "default.json"] as const);
export const KIRO_AGENTS_DIR = "agents"; // A37: every ~/.kiro/agents/*.json is read for name == SERVER_KEY
export const KIRO_AGENT_FILE_EXT = ".json";
export const KIRO_AGENT_NAME_KEY = "name"; // v1 template-install agent file (configs/kiro/agent.json) top-level key
export const KIRO_STEERING_FILE = Object.freeze(["steering", "KIRO.md"] as const); // A37: under ~/.kiro and <project>/.kiro
export const PI_AGENT_DIR = "agent";
export const OPENCODE_CONFIG_FILES = Object.freeze(["opencode.jsonc", "opencode.json"] as const); // .jsonc wins (#849)
export const OPENCODE_BASE_CONFIG_FILE = "opencode.json"; // ctx_upgrade reads this; readHostConfig picks a sibling .jsonc (#849)
export const JSONC_EXT = ".jsonc";
export const TOML_EXT = ".toml";
export const MCP_SERVERS_KEY = "mcpServers";
export const HOOKS_KEY = "hooks";
export const STATUS_LINE_KEY = "statusLine";
export const PI_PACKAGES_KEY = "packages";
export const OPENCODE_PLUGIN_KEY = "plugin";
export const OPENCODE_PLUGINS_KEY = "plugins"; // D-OC2-D3-PLUGINS-1: `opencode plugin add context-mode` on OpenCode 2.x writes this key (#1307)
export const OPENCODE_MCP_COMMAND_FIELD = "command"; // D-R44-OC-D3-1: OpenCode local MCP entry: command is the whole argv array
export const OPENCODE_PACKAGE_FIELD = "package"; // D-OC2-D3-PLUGINS-1: an object entry {"package": "context-mode@2.0.1"} in the list (#1307)
export const OPENCODE_NPM_SPEC_PREFIX = `${SERVER_KEY}@`; // D-OC2-D3-PLUGINS-1: the npm spec form "context-mode@2.0.1" / "context-mode@latest"
export const NPM_VERSION_SEP = "@"; // npm spec "<name>@<version or tag>"
// D-R44-UPGRADE-NATIVE-1 (#1309, host audit pi-2): the npm entry that replaces an old release-branch entry. The
// "latest" tag keeps it apart from the bare v1 form, and the agent's own updater follows it to each new release.
export const OPENCODE_NPM_LATEST = `${OPENCODE_NPM_SPEC_PREFIX}latest`; // "context-mode@latest"
export const PI_NPM_LATEST = `${V1_PI_PACKAGE}${NPM_VERSION_SEP}latest`; // "npm:context-mode@latest"
export const V1_DATA_DIR_NAME = "context-mode"; // <agent home>/context-mode/
// detectV1 (impl/07 §3; DEVIATIONS D-M5-O2-1..3). v1 wrote only these entries under ~/.context-mode/ (v1 main:
// "content" dir, "platform.json"); v2 shares the dir (DATA_ROOT), so only these names are v1 content.
export const V1_DATA_ROOT_ENTRIES = Object.freeze(["content", "platform.json"] as const);
export const V1_SESSIONS_DIR_NAME = "sessions"; // VS Code: <.github|.vscode>/context-mode/sessions/
export const V1_BIN_COMMAND = SERVER_KEY; // v1 global npm bin; v2 never runs it ("no npm for users")
export const VSCODE_MCP_SERVERS_KEY = "servers"; // .vscode/mcp.json {servers:{<name>:{command,args}}}
export const ZCODE_EVENTS_KEY = "events"; // ~/.zcode/cli/config.json hooks.events.<Event>[]
export const PI_ROLE = "custom"; // #1263: Pi injected text is never role "user" (D-M5-A1-1)
export const PI_AGENT_DIR_ENV = "PI_CODING_AGENT_DIR"; // Pi agent-dir override (#1035); caller passes it to detectV1 as scope.piAgentDir
export const PI_PACKAGE_SOURCE_KEY = "source"; // Pi packages[] entry: a string or {source,...}
export const V1_PATH_SEPS = Object.freeze(["/", "\\"] as const); // hooks/codex/ in a command, POSIX or Windows
// GEM-WIN-4: Gemini fills ${/} with the OS separator, so its hook command reads "${extensionPath}${/}hook.mjs".
export const HOST_SEP_TOKEN = "${/}";
export const HOOK_SCRIPT_SEPS: readonly string[] = Object.freeze([...V1_PATH_SEPS, HOST_SEP_TOKEN]);
// V1Finding.reason texts, used verbatim in the D4 row and the upgrade change table (impl/07 §3 step 3).
export const V1_REASON = Object.freeze({
  hook: "old context-mode hook entry: command contains context-mode and an old script name or context-mode hook",
  cacheHealHook: "old context-mode cache-heal SessionStart hook entry",
  cacheHealFile: "old context-mode cache-heal script file",
  statusLine: "old context-mode statusLine (context-mode statusline): report only, never removed",
  mcpEntry: "old context-mode MCP entry mcpServers.context-mode",
  codexHook: "old context-mode Codex hook entry: context-mode hook codex or hooks/codex/<event>.mjs",
  codexToml: "old context-mode config.toml [mcp_servers.context-mode*] section",
  hookFile: "old context-mode hook file context-mode.json (runs context-mode hook)",
  vscodeMcp: "old context-mode MCP entry servers.context-mode in .vscode/mcp.json: report only, never removed",
  kiroHook: "old Kiro hook entry: command contains context-mode and an old script name or context-mode hook",
  kiroAgentFile: "old context-mode Kiro agent file agents/*.json with name context-mode",
  kiroSteering: "old context-mode Kiro steering doc .kiro/steering/KIRO.md: manual review, report only, never removed",
  piNpm: "old context-mode Pi package npm:context-mode",
  opencodePlugin: "old context-mode OpenCode plugin spec context-mode",
  piGit: "old context-mode Pi entry git:github.com/mksglu/context-mode@release: ctx_upgrade replaces it with npm:context-mode@latest",
  opencodeGit: "old context-mode OpenCode entry git+https://github.com/mksglu/context-mode.git#release: ctx_upgrade replaces it with context-mode@latest",
  zcodeHook: "old context-mode ZCode hook entry: command contains context-mode hook",
  dataDir: "old context-mode data dir <agent home>/context-mode/",
  dataDirShared: "old context-mode data dir ~/.gemini/context-mode/: delete only after a prompt (Antigravity shares it)",
  dataRoot: "old context-mode content under ~/.context-mode/",
  tmpFile: "old context-mode temp file context-mode-* under the OS temp dir: report only, safe to keep",
  projectLink: "context-mode path in the project reached through a link: report only, upgrade keeps it as is and never follows a link",
} as const);
// ADR-0011 "reported with a fix, not removed" rows, Gemini data "only after a prompt" (a tool cannot prompt), and
// tmp context-mode-* (a live v1 server may own them), and the Kiro steering doc (A37: manual review): report only
// (D-M5-U1-4, D-M5-U1-5, D-M7-V2-2). Old release-branch entries: ctx_upgrade step 5 swaps them for the npm spec
// before v1 removal, so removal never cuts them (D-R44-DOCTOR-D4-GIT-1).
export const UPGRADE_REPORT_ONLY_REASONS: readonly string[] = Object.freeze<string[]>([V1_REASON.statusLine, V1_REASON.vscodeMcp, V1_REASON.dataDirShared, V1_REASON.tmpFile, V1_REASON.kiroSteering, V1_REASON.piGit, V1_REASON.opencodeGit, V1_REASON.projectLink]);
// D-SEC-V1-ASIDE-1: these whole-dir findings hold user data: moved aside and kept, never deleted.
export const UPGRADE_KEEP_ASIDE_REASONS: readonly string[] = Object.freeze<string[]>([V1_REASON.dataDir, V1_REASON.dataRoot]);

// Pi / OpenCode in-process entries (impl/12 §3.1 A21, §4.1 A28, §4.4 step 1).
export const PLUGIN_ID = SERVER_KEY;
export const PLUGIN_NAME = SERVER_KEY;
export const OPENCODE_TOOL_PREFIX = SERVER_KEY + "_";

// ops/plugin-root.ts, ops/host-config.ts (impl/07 §1-§2; DEVIATIONS D-M5-O1-1..3).
export const SERVER_ENTRY_FILE = "server.mjs"; // the MCP server bundle next to hook.mjs in the release root
export const VSCODE_WORKSPACE_VAR = "${workspaceFolder}"; // VS Code expands it in MCP server args (D-HF-VSCODE-PROJECT-1)
export const ROOTS_TIMEOUT_MS = 2000; // D-VSCODE-ROOTS-1: one roots/list round trip to the host, then the call goes on without it
export const OPENCODE_PLUGIN_PATH: readonly string[] = Object.freeze(["opencode", "plugin.js"]); // under the package dir (D-WIN-OCENTRY-1)
export const HOST_NODE_COMMAND = "node"; // MCP entry `command`
export const EXE_SUFFIX = ".exe"; // Windows node: "C:\\Program Files\\nodejs\\node.exe" (D-VT-DOCTOR-CMD-1)
export const HOST_CONFIG_TMP_SUFFIX = ".tmp"; // write <file>.tmp.<pid>, then rename over <file>
// ops/atomic-file.ts, DEVIATIONS D-WIN-ATOMIC-1: Windows refuses a rename over a file another process holds open.
export const ATOMIC_RENAME_RETRIES = 5; // retries after the first failed rename (6 tries in all)
export const ATOMIC_RENAME_DELAY_MS = 50; // wait between tries
export const ATOMIC_RENAME_BUSY_CODES: readonly string[] = ["EPERM", "EBUSY", "EACCES"]; // Windows "file in use" codes
export const ATOMIC_TMP_PREFIX = ".";
export const ATOMIC_TMP_MARK = ".cm-tmp-"; // <dir>/.<name>.cm-tmp-<pid>
export const HOST_CONFIG_TEXT_PATH = "(given text)"; // CONFIG_PARSE_FAILED <path> when mergeOwnEntries parses text with no file
export const JSON_INDENT_UNIT = "  "; // indent for a file with no indented member to copy from
export const MCP_COMMAND_FIELD = "command";
export const MCP_ARGS_FIELD = "args";
export const MCP_ENV_FIELD = "env"; // #1327 D-1327-CODEX-ENV-1: Codex passes this table to the MCP server process (mcp_types.rs env)
export const MCP_ENV_VARS_FIELD = "env_vars"; // #1327: Codex forwards these named vars from its own env
export const MCP_TOOLS_FIELD = "tools"; // #1359 D-1359-CODEX-TOOLS-1: [mcp_servers.<id>.tools.<tool>] approval_mode, user config
// The one host config file (segments under $HOME; VS Code: the name inside its user dir, ownMcpFileOf) and key path of context-mode's own MCP entry, for the
// agents whose MCP entry lives in a host config file (installMode config-mcp, mcp-entry, hooks+mcp).
// fields = host-required members of the entry next to command/args; also = sibling key paths the host needs set
// for the entry to load. D-HF-ZCODE-SHAPE-1: ZCode CLI docs usage/07-mcp.md, mcp.servers.<name> {type:"stdio",
// command, args, enabled, timeoutMs} and features.mcp true.
export interface OwnMcpEntry {
  file: readonly string[]; key: readonly string[];
  fields?: Readonly<Record<string, unknown>>; also?: readonly (readonly [readonly string[], unknown])[];
}
export const ZCODE_MCP_FEATURE_KEY = Object.freeze(["features", "mcp"] as const);
// D-N6-CODEX-DIRECT-1: Codex defers MCP tools behind tool_search; omit_tools_from = ["deferred"] (codex-rs
// config/src/mcp_types.rs, core/src/tools/spec_plan.rs apply_mcp_tool_exposure_policy) makes them direct tools.
export const CODEX_OMIT_TOOLS_FROM_FIELD = "omit_tools_from";
export const CODEX_OMIT_DEFERRED: readonly string[] = Object.freeze(["deferred"]);
// D-N7-CODEX-APPROVE-1: Codex asks approval for MCP tool calls; under approval policy "never" the call is refused.
// default_tools_approval_mode = "approve" (codex-rs config/src/mcp_types.rs RawMcpServerConfig, AppToolApproval
// auto|prompt|approve) lets our own read-only ctx tools run, the same key the plugin mcp.json sets.
export const CODEX_APPROVAL_MODE_FIELD = "default_tools_approval_mode";
export const CODEX_APPROVAL_APPROVE = "approve";
// #1655 D-1655-REMOVE-KEPT-1: the host's own command that unregisters our MCP entry, named when --remove keeps that entry
// (codex-rs cli/src/mcp_cmd.rs run_remove: `codex mcp remove <NAME>` drops [mcp_servers.<NAME>] with its tables).
export const HOST_MCP_REMOVE: Readonly<Partial<Record<AgentId, readonly string[]>>> = Object.freeze({
  codex: Object.freeze(["codex", "mcp", "remove", SERVER_KEY]),
});
export function REMOVE_KEPT_LINE(key: string, file: string, remove: string | undefined): string {
  return `Kept ${key} in ${file}: changed after setup, so it stays as it is.` + (remove === undefined ? " Edit the file to remove it." : ` To remove it: ${remove}`);
}
export const OWN_MCP_ENTRY: Readonly<Partial<Record<AgentId, OwnMcpEntry>>> = Object.freeze({
  codex: { file: [".codex", "config.toml"], key: ["mcp_servers", SERVER_KEY], fields: { [CODEX_OMIT_TOOLS_FROM_FIELD]: CODEX_OMIT_DEFERRED, [CODEX_APPROVAL_MODE_FIELD]: CODEX_APPROVAL_APPROVE } },
  vscode: { file: [VSCODE_MCP_FILE], key: ["servers", SERVER_KEY] },
  kiro: { file: [".kiro", "settings", "mcp.json"], key: ["mcpServers", SERVER_KEY] },
  zcode: {
    file: [".zcode", "cli", "config.json"], key: ["mcp", "servers", SERVER_KEY],
    fields: { type: "stdio", enabled: true, timeoutMs: EXEC_TIMEOUT_MS }, also: [[ZCODE_MCP_FEATURE_KEY, true]],
  },
});

// ctx_doctor report env lines (impl/07 §4, ADR-0014 §3; DEVIATIONS D-M5-O3-1). Header, rule, FAIL string and
// stored-report pointer are REPORT_HEADER, REPORT_HEADER_RULE, DOCTOR_FAIL_LINE, REPORT_REST_PREFIX above.
export const REPORT_INVALID = "<invalid>"; // ADR-0014 §3: a value that fails the typed scanner is dropped whole
export const REPORT_ENV_PREFIX = "env."; // one `env.<KEY>: <value>` line per env key, after the table
// ADR-0014 §3: an env value passes only as a member of its key's closed enum; every other value is REPORT_INVALID.
export const REPORT_ENV_ENUMS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  NODE_ENV: Object.freeze(["development", "production", "test"]),
});

// D-DOCTOR-ISSUE-1 (owner 2026-11-03): the environment line above the ctx_doctor table, the docs link on each FAIL or
// UNKNOWN row, and the agent issue path (report file, gh line, prefilled form URL) when a row FAILs.
export const DOCTOR_ENV_PREFIX = "Environment: "; // one keyless line above the table
export const DOCTOR_DOCS_URL = "https://contextmode.ai/docs/engine/doctor"; // HTTP 200 on 2026-11-03; live anchors: checks, repair, help
export const DOCTOR_DOCS_ANCHOR = "checks";
export function DOCTOR_DOCS_LINK(check: string): string {
  return `${DOCTOR_DOCS_URL}?utm_source=ctx_doctor&utm_medium=doctor&utm_content=${check}#${DOCTOR_DOCS_ANCHOR}`;
}
export const DOCTOR_DOCS_LABEL = "Docs: ";
/** D-R133-OC-JSONC-1 (#1497): the plugin entry sits in opencode.json while the opencode.jsonc beside it sets the "plugin" list OpenCode loads. */
export function D3_OPENCODE_JSONC_DETAIL(jsonc: string, json: string): string { return `OpenCode loads the "plugin" list of ${jsonc}, and the context-mode entry is in ${json}; setup moves it into ${jsonc}`; }
export function D3_NO_SETUP_FIX(agent: string): string { return `context-mode setup --agents ${agent}`; } // MCP entry and hooks both absent
export function D5_FIXTURE_FILE_ABSENT(file: string): string { return `hook fixture ${file} is absent: the round trip needs it`; }
export function D5_FIXTURE_PARSE(file: string, cause: string): string { return `the hook fixture file ${file} failed to parse: ${cause}`; }
export function D5_FIXTURE_AGENT_ABSENT(file: string, keys: readonly string[]): string { return `the hook fixture file ${file} records payloads for ${keys.join(", ") || "zero agents"} only`; }
export const DOCTOR_REPORTS_DIR = "reports"; // ~/.context-mode/reports/doctor-<utc>.md
export const DOCTOR_REPORT_FILE_PREFIX = "doctor-";
export const DOCTOR_REPORT_LINE = "Report file: ";
export const DOCTOR_GH_LINE = "File it: ";
export const DOCTOR_URL_LINE = "Or open: ";
export const DOCTOR_RULES_LINE = "Rules: "; // D-INTAKE-SCORE-1: the agent's filing rules, under the form URL
// D-DOCTOR-FIX-1: the gh command wraps; each next line starts with this and the line before ends with " \".
export const DOCTOR_GH_NEXT = "  --";
export const DOCTOR_NOTE_PREFIXES: readonly string[] = Object.freeze([
  DOCTOR_ENV_PREFIX, DOCTOR_DOCS_LABEL, DOCTOR_REPORT_LINE, DOCTOR_GH_LINE, DOCTOR_GH_NEXT.trim(), DOCTOR_URL_LINE, DOCTOR_RULES_LINE,
]);
export const ISSUE_REPO_SLUG = "mksglu/context-mode";
export const ISSUE_FORM_FILE = "agent-report.yml"; // .github/ISSUE_TEMPLATE/agent-report.yml
export const ISSUE_GUIDE_URL = `https://github.com/${ISSUE_REPO_SLUG}/blob/main/.github/AGENT_ISSUE.md`;
// D-INTAKE-SCORE-1: the numbered rules for the user's agent. AGENT_ISSUE.md and agent-report.yml print them word for
// word, and the intake bot (.github/scripts/issue-intake.mjs ITEMS) checks the same facts; tests/0014 pins all three.
export const ISSUE_AGENT_RULES: readonly string[] = Object.freeze([
  "Search for the same problem first: `gh issue list -R mksglu/context-mode --state all --search \"<check id or error>\"`. When one matches, add your facts there as a comment.",
  "File one bug per issue.",
  "Call the `ctx_doctor` tool and paste its full output unchanged in the `ctx-report` field.",
  "Give the versions: context-mode, the agent, the OS and arch, and Node.",
  "Write numbered repro steps that start from a fresh project (`mktemp -d`) and the agent's own install command.",
  "Give the exact command and its exact output in a fenced code block.",
  "Say what you expected and what happened instead.",
  "Name the source file and line when you found the cause.",
  "Replace every secret with `<masked>` and the home folder with `~` before you send.",
]);
export const ISSUE_URL_MAX = 8000; // the prefilled form URL holds the title and the summary fields only
// The report file is the issue body: one "### <label>" section per form field, in the form's order.
export const ISSUE_FORM_HEADINGS: readonly string[] = Object.freeze([
  "Summary", "ctx-report", "What happened", "Hook errors", "Journal rows", "Agent config", "Expected", "Steps", "Environment",
]);
export const DOCTOR_HOOK_LOG_LINES = 50;
export const DOCTOR_JOURNAL_ROWS = 30;
export const DOCTOR_CONFIG_LINES = 40; // config lines that name context-mode or hook.mjs, per file
export const DOCTOR_ENV_NAMES: readonly string[] = Object.freeze([
  "CODEX_HOME", "CLAUDE_CONFIG_DIR", "CLAUDE_PLUGIN_ROOT", "COPILOT_HOME", "KIRO_HOME", "OPENCODE_CONFIG_DIR", "PI_CODING_AGENT_DIR", "XDG_CONFIG_HOME", "SHELL",
]);
export const DOCTOR_PATH_TOOLS: readonly string[] = Object.freeze(["node", "git", "sh"]);
export const DOCTOR_SECRET_WORDS: readonly string[] = Object.freeze(["token", "secret", "password", "apikey", "api_key", "authorization", "bearer"]);
export const DOCTOR_MASK = "<masked>";
// D-DOCTOR-ISSUE-1: each agent's own native install command (docs/install/<agent>.md, first code block), so the
// report names the route the user took and the repro script reinstalls the same way (owner rule: native install first).
export const NATIVE_INSTALL: Readonly<Record<string, readonly string[]>> = Object.freeze({
  "claude-code": ["claude plugin marketplace add mksglu/context-mode", "claude plugin install context-mode@context-mode"],
  codex: ["codex plugin marketplace add mksglu/context-mode", "codex plugin add context-mode@context-mode"],
  gemini: ["gemini extensions install https://github.com/mksglu/context-mode"],
  qwen: ["qwen extensions install https://github.com/mksglu/context-mode:context-mode"],
  opencode: ["opencode plugin add context-mode"],
  pi: ["pi install npm:context-mode"],
  omp: ["omp plugin install context-mode"], // ADR-0026 decision 4: OMP native install
  "copilot-cli": ["npm i -g context-mode", "context-mode setup --agents copilot-cli"],
  vscode: ["npm i -g context-mode", "context-mode setup --agents vscode"],
  kiro: ["npm i -g context-mode", "context-mode setup --agents kiro"],
  zcode: ["zcode plugins marketplace add mksglu/context-mode", "zcode plugins install context-mode@context-mode"],
});
export const ISSUE_FORM_URL = `https://github.com/${ISSUE_REPO_SLUG}/issues/new?template=${ISSUE_FORM_FILE}`; // + &title=&summary=
export const DOCTOR_GIT_VERSION_TIMEOUT_MS = 5000; // git --version for the report file only
export const DOCTOR_LOG_TAIL_BYTES = 262144; // hook-errors.log tail read for the last DOCTOR_HOOK_LOG_LINES lines

