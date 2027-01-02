// impl/06 §6, ADR-0017 R5, PRD §4/§8; DEVIATIONS D-M4-arch-3 (handler shape (input, ctx)), D-M4-S4-1
// (source scope matches `sources.label`). ctx_purge: exactly one scope of session/source/project,
// deleted inside one withWrite (BEGIN IMMEDIATE) on this project's own context.db only.
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod/v4";
import {
  PURGE_BUSY_LINE,
  PURGE_MANY_SCOPES_LINE,
  PURGE_NO_SCOPE_LINE,
  PURGE_SCOPES,
  PURGE_SUMMARY,
  SQLITE_BUSY_CODE,
  SQLITE_PRIMARY_CODE_MASK,
} from "../contracts/constants.ts";
import type { CtxPurgeInput, DbHandle, ToolContext, ToolReply } from "../contracts/types.ts";
import { closeDb, openDb, withWrite } from "../store/db.ts";
import { countGone, deleteChunkRows, LAYOUT_SWEEP, pickSource } from "../store/fts.ts";
import { unknownField } from "./search.ts";

export type { CtxPurgeInput } from "../contracts/types.ts";

type PurgeScope = (typeof PURGE_SCOPES)[number];

export const ctxPurgeSchema = z.object({
  session: z.string().optional(),
  source: z.string().optional(),
  project: z.boolean().optional(),
}, { error: unknownField }).strict();

function reply(text: string, isError: boolean): ToolReply {
  return { text, isError, sandboxBytes: 0 };
}

// Step 1: a scope is set when its field is present; `project: false` asks for no project purge.
function scopesOf(input: CtxPurgeInput): PurgeScope[] {
  const set: Record<PurgeScope, boolean> = {
    session: input.session !== undefined,
    source: input.source !== undefined,
    project: input.project === true,
  };
  return PURGE_SCOPES.filter((s) => set[s]);
}

function changes(raw: DatabaseSync, sql: string, ...args: Array<string | number>): number {
  return Number(raw.prepare(sql).run(...args).changes);
}

// The rows of the sources go last; their text stays in the indexes until the upkeep after the reply (#1424 D-1424-UPKEEP-1).
function sourceRows(raw: DatabaseSync, where: string, arg: string | number): number {
  for (const sql of countGone(where)) raw.prepare(sql).run(arg);
  return changes(raw, "DELETE FROM sources WHERE " + where, arg);
}

// Steps 3-5: the rows deleted for one scope, summed across the tables it touches.
function purgeScope(db: DbHandle, scope: PurgeScope, input: CtxPurgeInput): number {
  const raw = db.raw;
  if (scope === "session") {
    // D-1527-PURGE-SESSION-1: the session's events, and the sources and chunks it indexed (v1 purgeSession, ADR-0017 R5).
    const session = input.session as string;
    const events = changes(raw, "DELETE FROM events WHERE session_id = ?", session);
    // The chunk deletes scan each chunk table (source_id is UNINDEXED); a session that indexed nothing skips them.
    if (raw.prepare("SELECT 1 FROM sources WHERE session_id = ? LIMIT 1").get(session) === undefined) return events;
    return events + deleteChunkRows(raw, { session }) + sourceRows(raw, "session_id = ?", session);
  }
  if (scope === "source") {
    // D-PATH-LABEL-1: a path label is named by either slash form. D-LABEL-HANDLE-1/2: a stored label wins, then
    // a source's handle (so a long label is purged by its short handle); no "#" suffix match for a delete.
    // D-HANDLE-SCOPE-2 (#1493): a handle deletes that one source; a label deletes every source with it.
    const pick = pickSource(db, input.source as string, false);
    if (pick.via === "handle" && pick.id !== null) {
      return deleteChunkRows(raw, { sourceId: pick.id }) + sourceRows(raw, "id = ?", pick.id);
    }
    const label = pick.label;
    return deleteChunkRows(raw, { label }) + sourceRows(raw, "label = ?", label);
  }
  const chunks = deleteChunkRows(raw, "all");
  return changes(raw, "DELETE FROM events") + chunks + changes(raw, "DELETE FROM sources");
}

// PRD §4: SQLITE_BUSY past the node:sqlite timeout is the busy line; no added retry loop.
function isBusy(err: unknown): boolean {
  const code = (err as { errcode?: unknown } | null)?.errcode;
  return typeof code === "number" && (code & SQLITE_PRIMARY_CODE_MASK) === SQLITE_BUSY_CODE;
}

async function handler(input: CtxPurgeInput, ctx: ToolContext): Promise<ToolReply> {
  const scopes = scopesOf(input);
  if (scopes.length === 0) return reply(PURGE_NO_SCOPE_LINE, true);
  if (scopes.length > 1) return reply(PURGE_MANY_SCOPES_LINE, true);
  const scope = scopes[0];
  try {
    const db = await openDb(ctx.project, { inCall: true }); // D-1457-INPROC-DEFER-4
    try {
      // Steps 2 and 6: one BEGIN IMMEDIATE; withWrite commits or rolls back.
      const rows = withWrite(db, (h) => {
        const n = purgeScope(h, scope, input);
        h.raw.exec(LAYOUT_SWEEP); // D-1651-LAYOUT-1
        return n;
      });
      return reply(PURGE_SUMMARY(rows, scope), false); // steps 7-8
    } finally {
      closeDb(db);
    }
  } catch (err) {
    if (isBusy(err)) return reply(PURGE_BUSY_LINE, true);
    throw err;
  }
}

export const ctxPurge = Object.freeze({
  name: "ctx_purge",
  description: "",
  schema: ctxPurgeSchema,
  readOnly: false,
  alwaysLoad: false,
  handler,
});
