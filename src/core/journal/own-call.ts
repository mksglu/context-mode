// src/core/journal/own-call.ts
// D-HF-INPROC-JOURNAL-1 (OPEN-ITEMS H6): the in-process entries (opencode plugin, pi extension) run ctx_* tools
// without the MCP server, so they write the server's per-call row themselves (impl/00 §5.2 step 5, ADR-0009 §0).
// One DB handle per project per entry instance; a failed open leaves no entry, so the next call opens again.
import { existsSync } from "node:fs";
import type { DbHandle, ProjectContext, ToolContext, ToolReply } from "../contracts/types.ts";
import { DOCTOR_TOOL_NAME, UPGRADE_TOOL_NAME } from "../contracts/constants.ts";
import { closeDb, openDb } from "../store/db.ts";
import { appendEvent, ownCallRow } from "./append.ts";
import { reportDetached } from "../hooks/fallback.ts";

// D-1457-INPROC-DEFER-4: ctx_doctor and ctx_upgrade are the calls a user runs to bring the store up to date (D8 names
// ctx_upgrade), so their row open runs every step, as the MCP server's journal open does.
const OWNER_TOOLS: ReadonlySet<string> = new Set([DOCTOR_TOOL_NAME, UPGRADE_TOOL_NAME]);

export type OwnJournal = (project: ProjectContext, ctx: ToolContext, name: string, reply: ToolReply) => Promise<void>;

export function ownJournal(): OwnJournal {
  const handles = new Map<string, Promise<DbHandle>>();
  return async (project, ctx, name, reply) => {
    let opening = handles.get(project.dbPath);
    if (opening === undefined) {
      // D-1457-INPROC-DEFER-4: this open runs on the host's thread, so it stops before a step that indexes the existing
      // rows; ctx_doctor and ctx_upgrade (or the MCP server, on a host that has one) run that step.
      opening = openDb(project, { inCall: true });
      handles.set(project.dbPath, opening);
      opening.catch(() => handles.delete(project.dbPath));
    }
    try {
      appendEvent(await opening, ownCallRow(project, ctx, name, reply));
      // A store that ctx_upgrade mode "uninstall" removed stays removed: this open never creates one.
      if (OWNER_TOOLS.has(name) && existsSync(project.dbPath)) closeDb(await openDb(project));
    } catch (err) {
      // The reply already reached the host; a lost row is reported, never turned into a tool failure.
      // D-1477-INPROC-STDERR-1: this entry runs in the host process, so the report goes to hook-errors.log, not its TUI.
      reportDetached(project.agent, "journal", err, "context-mode: no journal row: " + (err instanceof Error ? err.message : String(err)) + "\n");
    }
  };
}
