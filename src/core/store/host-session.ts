// D-1531-CC-RESUME-SID-1 (#1531): the session a host process works in, as its SessionStart hook last named it, for the MCP
// server that process spawned. Claude Code 2.1.347 spawns the server with CLAUDE_CODE_SESSION_ID set to a new, empty id on
// `claude --continue`, then switches to the resumed session: every hook carries the resumed id and CLAUDE_PID, the pid of
// the claude process, which is the server's parent. One small file per host pid: <projectDir>/hosts/<pid>.json, holding
// {"session": id, "at": epoch ms}. A record older than the server process is another process's (a pid used again).
// D-CI-PERF-7: node:fs through getBuiltinModule; a static ESM import of node:fs also loads fs/promises, readline and streams.
const { mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } = process.getBuiltinModule("node:fs") as typeof import("node:fs");
import { join } from "node:path";
import { HOST_SESSIONS_DIR_NAME, HOST_SESSION_FILE_EXT } from "../contracts/constants.ts";

const DIGIT_0 = 48;
const DIGIT_9 = 57;

/** A positive decimal pid as the host writes it, else undefined. A digit loop, no regex. */
export function hostPidOf(value: string | undefined): number | undefined {
  if (value === undefined || value === "") return undefined;
  for (let i = 0; i < value.length; i += 1) {
    const c = value.charCodeAt(i);
    if (c < DIGIT_0 || c > DIGIT_9) return undefined;
  }
  const pid = Number(value);
  return Number.isSafeInteger(pid) && pid > 0 ? pid : undefined;
}

function recordPath(projectDir: string, pid: number): string {
  return join(projectDir, HOST_SESSIONS_DIR_NAME, String(pid) + HOST_SESSION_FILE_EXT);
}

/** SessionStart: host process `pid` now works in `sessionId`. A private name, then one rename: a reader never sees half a file. */
export function writeHostSession(projectDir: string, pid: number, sessionId: string): void {
  const file = recordPath(projectDir, pid);
  const tmp = file + "." + String(process.pid) + ".tmp";
  const text = JSON.stringify({ session: sessionId, at: Date.now() });
  try {
    writeFileSync(tmp, text, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    mkdirSync(join(projectDir, HOST_SESSIONS_DIR_NAME), { recursive: true }); // the first record of this project
    writeFileSync(tmp, text, "utf8");
  }
  renameSync(tmp, file);
}

// The last record read per file, by inode and mtime: each write is a new file (rename), so a call reads the file only
// after a SessionStart changed it, and otherwise pays one stat.
const lastRead = new Map<string, { ino: number; mtimeMs: number; session: string | undefined; at: number }>();

/** The session host process `pid` named at or after `since` (epoch ms), else undefined (no record, or an older one). */
export function readHostSession(projectDir: string, pid: number, since: number): string | undefined {
  const file = recordPath(projectDir, pid);
  const st = statSync(file, { throwIfNoEntry: false });
  if (st === undefined) return undefined; // no SessionStart of this host process in this project
  let rec = lastRead.get(file);
  if (rec === undefined || rec.ino !== st.ino || rec.mtimeMs !== st.mtimeMs) {
    rec = { ino: st.ino, mtimeMs: st.mtimeMs, ...parseRecord(file) };
    lastRead.set(file, rec);
  }
  return rec.at >= since ? rec.session : undefined;
}

function parseRecord(file: string): { session: string | undefined; at: number } {
  try {
    const { session, at } = JSON.parse(readFileSync(file, "utf8")) as { session?: unknown; at?: unknown };
    if (typeof session === "string" && session !== "" && typeof at === "number") return { session, at };
  } catch {
    // replaced or removed between the stat and the read, or not a record: no session from it
  }
  return { session: undefined, at: Number.NEGATIVE_INFINITY };
}

/** D-1559-RETENTION-SESSION-1: every host record of the project as {pid, session}, read once (retention at a server start). */
export function hostSessions(projectDir: string): { pid: number; session: string }[] {
  let names: string[];
  try {
    names = readdirSync(join(projectDir, HOST_SESSIONS_DIR_NAME));
  } catch {
    return []; // no SessionStart wrote a record in this project
  }
  const out: { pid: number; session: string }[] = [];
  for (const name of names) {
    if (!name.endsWith(HOST_SESSION_FILE_EXT)) continue; // a writer's private .tmp name
    const pid = hostPidOf(name.slice(0, name.length - HOST_SESSION_FILE_EXT.length));
    if (pid === undefined) continue;
    const { session } = parseRecord(join(projectDir, HOST_SESSIONS_DIR_NAME, name));
    if (session !== undefined) out.push({ pid, session });
  }
  return out;
}
