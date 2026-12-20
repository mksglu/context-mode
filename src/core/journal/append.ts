// impl/02 §10, impl/00 §4 signature (DEVIATIONS D-M1-1), ADR-0009 §0: the one journal write path.
// The server calls it for its own ctx_* calls; hooks call it for host tools. No retry. The only dedup is
// the store-level cost-row index (D-M5-arch-2).
import type { SQLInputValue } from "node:sqlite";
import type { DbHandle, NewJournalRow, ProjectContext, ToolContext, ToolReply } from "../contracts/types.ts";
import { withWrite } from "../store/db.ts";

const COLUMNS =
  "events(session_id, worktree, agent, kind, tool, key, path, ok, exit_code, bytes, body, turn," +
  " sandbox_bytes, returned_bytes, created_at, accessed_at, subagent, call_id)" +
  " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";
const INSERT_SQL = "INSERT INTO " + COLUMNS;
// D-M5-arch-2, impl/06 A-stats-dedup-mechanism: one `cost` row per (session_id, turn), kept by the
// partial unique index idx_events_cost_session_turn (schema v2). A duplicate is ignored, not an error.
const INSERT_COST_SQL = "INSERT OR IGNORE INTO " + COLUMNS;
const COST_SEQ_SQL = "SELECT seq FROM events WHERE kind = 'cost' AND session_id = ? AND turn = ?";

/** The statements of one events row: the INSERT with its arguments, and for a `cost` row the SELECT of the kept row's
 * seq (D-M5-arch-2). created_at and accessed_at sit at NOW_ARGS. appendEvent and the server's journal writer thread
 * (D-WIN-EXIT-2, journal/writer.ts) run these same statements. */
export interface EventInsert { sql: string; args: SQLInputValue[]; keptSql?: string; keptArgs?: SQLInputValue[] }
export const NOW_ARGS: readonly number[] = [14, 15];

export function eventInsert(row: NewJournalRow, now: number, applied: number = now): EventInsert {
  const isCost = row.kind === "cost";
  const args: SQLInputValue[] = [
    row.session_id, row.worktree, row.agent, row.kind, row.tool, row.key, row.path, row.ok,
    row.exit_code, row.bytes, row.body, row.turn, row.sandbox_bytes, row.returned_bytes, now, applied, row.subagent ?? null,
    row.call_id ?? null,
  ];
  return isCost ? { sql: INSERT_COST_SQL, args, keptSql: COST_SEQ_SQL, keptArgs: [row.session_id, row.turn] } : { sql: INSERT_SQL, args };
}

/** Insert one events row and return its seq. A duplicate `cost` row returns the kept row's seq.
 * withWrite errors propagate unchanged. */
export function appendEvent(db: DbHandle, row: NewJournalRow, at?: number): number {
  return withWrite(db, (h) => {
    // created_at is taken inside the write, so two writers never disagree on clock source (§10 step 1).
    // D-1401-SPOOL-1: a spooled hook row keeps the time the hook took it (`at`), not the drain time, as created_at.
    // #1586 D-1586-WARM-APPLIED-1: accessed_at is the time the row reached the store, taken inside the write, so it
    // grows with seq (retention's warm-session search reads it).
    const now = Date.now();
    const ins = eventInsert(row, at ?? now, now);
    const res = h.raw.prepare(ins.sql).run(...ins.args);
    // Read inside the same transaction, before commit (§10 step 3).
    if (res.changes === 1 || ins.keptSql === undefined) return Number(res.lastInsertRowid);
    const kept = h.raw.prepare(ins.keptSql).get(...(ins.keptArgs ?? [])) as { seq: number };
    return kept.seq;
  });
}

// ADR-0009 §1 ("cmd: key = tool + canonical command"), DEVIATIONS D-M2-2: a quote-aware state machine
// that folds whitespace outside quotes only (no regex). Outside quotes every whitespace run becomes
// one space and the ends are dropped; text inside '...' or "..." stays byte-identical; a backslash
// outside single quotes keeps the next character as it is. An open quote runs to the end.
export function canonicalKey(tool: string, code: string): string {
  let out = "";
  let quote = "";
  let escaped = false;
  let gap = false;
  for (const ch of code) {
    if (quote === "" && !escaped && ch.trim() === "") {
      gap = out !== "";
      continue;
    }
    if (gap) {
      out += " ";
      gap = false;
    }
    out += ch;
    if (escaped) {
      escaped = false;
    } else if (ch === "\\" && quote !== "'") {
      escaped = true;
    } else if (quote === "" && (ch === "'" || ch === '"')) {
      quote = ch;
    } else if (ch === quote) {
      quote = "";
    }
  }
  return tool + ":" + out;
}

/**
 * impl/00 §5.2 step 5, ADR-0009 §0: the one row an own ctx_* call writes. The MCP server and the in-process
 * entries (opencode plugin, pi extension) build it here, so ctx_stats counts the call the same way on every
 * host (D-HF-INPROC-JOURNAL-1, OPEN-ITEMS H6).
 */
export function ownCallRow(project: ProjectContext, ctx: ToolContext, name: string, reply: ToolReply): NewJournalRow {
  // D-M2-2: the handler's journal facts when it gives them, else the D-M1-T10-1 defaults (D-M4-A-1).
  const facts = reply.journal;
  return {
    session_id: ctx.sessionId,
    worktree: project.worktree,
    agent: project.agent,
    kind: reply.isError ? "toolerr" : facts?.kind ?? "cmd", // an error is toolerr, as the hook writes it
    tool: name,
    key: facts?.key ?? null,
    path: facts?.path ?? null,
    ok: reply.isError ? 0 : 1,
    exit_code: facts?.exit_code ?? null,
    bytes: reply.sandboxBytes,
    body: reply.text,
    turn: ctx.turn,
    sandbox_bytes: reply.sandboxBytes,
    returned_bytes: Buffer.byteLength(reply.text, "utf8"),
    call_id: ctx.callId ?? null, // D-1440-CC-SUBAGENT-1
  };
}

// D-1440-CC-SUBAGENT-1 (#1440): the PostToolUse hook of an own ctx_* call names the subagent on the row the server wrote
// for that call. Only a main-session row of this host changes; no row is added, so calls and savings stay the same.
const TAG_SUBAGENT_SQL = "UPDATE events SET subagent = ? WHERE call_id = ? AND agent = ? AND subagent IS NULL";

/** Set `subagent` on the own-call row with this call id. Returns the number of rows changed (0 or 1). */
export function tagSubagent(db: DbHandle, callId: string, agent: string, subagent: string): number {
  return withWrite(db, (h) => Number(h.raw.prepare(TAG_SUBAGENT_SQL).run(subagent, callId, agent).changes));
}
