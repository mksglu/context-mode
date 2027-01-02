// src/core/journal/own-call.ts
// D-HF-INPROC-JOURNAL-1 (OPEN-ITEMS H6): the in-process entries (opencode plugin, pi extension) run ctx_* tools
// without the MCP server, so they write the server's per-call row themselves (impl/00 §5.2 step 5, ADR-0009 §0).
// One DB handle per project per entry instance; a failed open leaves no entry, so the next call opens again.
import { existsSync, statSync } from "node:fs";
import { dirname } from "node:path";
import type { DbHandle, ProjectContext, ToolContext, ToolReply } from "../contracts/types.ts";
import { DOCTOR_TOOL_NAME, MS_PER_DAY, PURGE_TOOL_NAME, UPGRADE_TOOL_NAME } from "../contracts/constants.ts";
import { closeDb, openDb } from "../store/db.ts";
import { retentionPlan } from "../store/cleanup.ts";
import { buildAfterReply, markUpkeep, settled } from "../store/deferred.ts";
import { upkeepJob } from "../store/upkeep.ts";
import { appendEvent, ownCallRow } from "./append.ts";
import { reportDetached } from "../hooks/fallback.ts";

// D-1457-INPROC-DEFER-4: ctx_doctor and ctx_upgrade are the calls a user runs to bring the store up to date (D8 names
// ctx_upgrade), so their row open runs every step, as the MCP server's journal open does.
const OWNER_TOOLS: ReadonlySet<string> = new Set([DOCTOR_TOOL_NAME, UPGRADE_TOOL_NAME]);

/** close: #1516 D-1516-INPROC-HOOKDB-1, the host instance ends (Pi session_shutdown, OpenCode 2 dispose); a later call opens again. */
export type OwnJournal = ((project: ProjectContext, ctx: ToolContext, name: string, reply: ToolReply) => Promise<void>) & { close(): Promise<void> };

const inoOf = (path: string): number => { try { return statSync(path).ino; } catch { return -1; } };

type Kept = Promise<{ db: DbHandle; ino: number }>;

export function ownJournal(): OwnJournal {
  const handles = new Map<string, Kept>();
  const planned = new Set<string>(); // #1424: stores whose upkeep this process asked for
  const close = async (): Promise<void> => {
    const all = [...handles.values()];
    handles.clear();
    for (const p of all) await p.then(({ db }) => closeDb(db), () => undefined);
  };
  // #1588 D-1588-OWNJOURNAL-INODE-1: the kept handle opens again when the file at the path is a new one (the D8
  // recreate, a store set aside), as hookDb does (#1516 D-1516-INPROC-HOOKDB-1), so a row never lands in a removed file.
  const handleFor = async (project: ProjectContext): Promise<DbHandle> => {
    const key = project.dbPath;
    const kept = handles.get(key);
    if (kept !== undefined) {
      const got = await kept.catch(() => undefined);
      if (got !== undefined && got.db.raw.isOpen && got.ino === inoOf(key)) return got.db;
      if (handles.get(key) === kept) handles.delete(key);
      if (got !== undefined) closeDb(got.db);
    }
    // D-1457-INPROC-DEFER-4: this open runs on the host's thread, so it stops before a step that indexes the existing
    // rows; D-1457-AFTER-REPLY-1 runs that step after the row, on a worker thread (ctx_doctor and ctx_upgrade run it here).
    const opening: Kept = openDb(project, { inCall: true }).then((db) => ({ db, ino: inoOf(key) }));
    handles.set(key, opening);
    opening.catch(() => { if (handles.get(key) === opening) handles.delete(key); });
    return (await opening).db;
  };
  return Object.assign(async (project: ProjectContext, ctx: ToolContext, name: string, reply: ToolReply): Promise<void> => {
    try {
      const db = await handleFor(project);
      await settled(db.path); // D-1457-AFTER-REPLY-1: never the host thread in SQLite's busy wait on our own build
      appendEvent(db, ownCallRow(project, ctx, name, reply));
      // A store that ctx_upgrade mode "uninstall" removed stays removed: this open never creates one.
      if (OWNER_TOOLS.has(name) && existsSync(project.dbPath)) closeDb(await openDb(project));
    } catch (err) {
      // The reply already reached the host; a lost row is reported, never turned into a tool failure.
      // D-1477-INPROC-STDERR-1: this entry runs in the host process, so the report goes to hook-errors.log, not its TUI.
      reportDetached(project.agent, "journal", err, "context-mode: no journal row: " + (err instanceof Error ? err.message : String(err)) + "\n");
      return;
    }
    const report = (err: unknown): void => reportDetached(project.agent, "journal", err, "context-mode: after-reply store step: " + (err instanceof Error ? err.message : String(err)) + "\n");
    // #1424 D-1424-UPKEEP-1: the store upkeep, once per process and after each ctx_purge. This host writes no owner file, so
    // a session with a row in the last day counts as open, in this process or another, and this process never runs the
    // VACUUM of an old store (`sole`). An owner file that cannot be read costs the plan, never the reply.
    if (!planned.has(project.dbPath) || (name === PURGE_TOOL_NAME && !reply.isError)) {
      try {
        const plan = retentionPlan(dirname(dirname(project.projectDir)), project.projectKey, Date.now() - MS_PER_DAY, [ctx.sessionId]);
        markUpkeep(project.dbPath, upkeepJob(project.dbPath, plan, () => false));
        planned.add(project.dbPath);
      } catch (err) {
        report(err);
      }
    }
    // D-1457-AFTER-REPLY-1: a pending state index is built now, off this thread, after the row.
    buildAfterReply(project.dbPath, report);
  }, { close });
}
