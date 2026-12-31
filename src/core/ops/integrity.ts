// D8 sub-check 2, ADR-0010, impl/07 §5: PRAGMA integrity_check, and where it runs.
// D-1672-INTEGRITY-CHILD-1 (#1672): the check reads the whole file, about 10 ms per MB, in one SQLite call that nothing
// can stop. In an in-process host (OpenCode, Pi) it held the host's event loop for half a minute on a 3 GB store, and a
// host that restarts meanwhile lost the whole doctor report. A store over INTEGRITY_INLINE_MAX_BYTES is checked by a Node
// process of its own, which outlives this one and leaves its result in <projectDir>/integrity.json. The call waits
// INTEGRITY_WAIT_MS for it; after that D8 says the check runs, and the next call reads the result.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { dirname, join } from "node:path";
import {
  INTEGRITY_FILE_NAME, INTEGRITY_FRESH_MS, INTEGRITY_INLINE_MAX_BYTES, INTEGRITY_OK, INTEGRITY_POLL_MS, INTEGRITY_RUN_MAX_MS, INTEGRITY_WAIT_MS,
  PRAGMA_INTEGRITY_CHECK, SQLITE_CORRUPT_CODE, SQLITE_NOTADB_CODE, SQLITE_PRIMARY_CODE_MASK,
} from "../contracts/constants.ts";
import { nodeLaunch } from "../sandbox/host-node.ts";
import { isLive } from "../store/owners.ts";

/** "running": the check of a large store is not done yet, `bytes` is the file size. */
export type Integrity = { ok: boolean } | { running: true; bytes: number };
export interface IntegrityOptions { env: Record<string, string>; signal?: AbortSignal; inlineMaxBytes?: number; waitMs?: number; }

/** SQLITE_CORRUPT or SQLITE_NOTADB (primary code of node:sqlite's `errcode`), same test as store/db.ts. */
export function isCorrupt(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const code = (err as { errcode?: unknown }).errcode;
  if (typeof code !== "number") return false;
  const primary = code & SQLITE_PRIMARY_CODE_MASK;
  return primary === SQLITE_CORRUPT_CODE || primary === SQLITE_NOTADB_CODE;
}

/** The check in this process: passes only as the single row "ok"; a corrupt/not-a-db error is a failed check. */
function checkHere(db: DatabaseSync): Integrity {
  try {
    const rows = db.prepare(PRAGMA_INTEGRITY_CHECK).all();
    return { ok: rows.length === 1 && Object.values(rows[0] as Record<string, unknown>)[0] === INTEGRITY_OK };
  } catch (err) {
    if (isCorrupt(err)) return { ok: false };
    throw err;
  }
}

// The same check as a script of its own: argv is the store and the result file. It writes {pid, at} first, then
// {ok, at}, each as a private file and one rename. Any other error leaves no result, so the caller checks here itself.
const CHILD = [
  'const { renameSync, writeFileSync, rmSync } = require("node:fs");',
  "const [db, out] = process.argv.slice(1);",
  "const put = (v) => {",
  '  const tmp = out + "." + process.pid + ".tmp"; writeFileSync(tmp, JSON.stringify({ ...v, at: Date.now() }));',
  "  for (let n = 0; ; n += 1) {", // Windows: a reader that has the file open refuses the rename for a moment
  "    try { renameSync(tmp, out); return; } catch (err) { if (n === 40) { rmSync(tmp, { force: true }); throw err; } Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25); }",
  "  }",
  "};",
  "put({ pid: process.pid });",
  "let ok;",
  "try {",
  '  const { DatabaseSync } = require("node:sqlite");',
  "  const bun = process.versions.bun !== undefined;",
  "  const raw = new DatabaseSync(db, bun ? {} : { readOnly: true });", // D-R44-OC-SQLITE-RO-1
  '  if (bun) raw.exec("PRAGMA query_only = ON");',
  `  const rows = raw.prepare(${JSON.stringify(PRAGMA_INTEGRITY_CHECK)}).all();`,
  `  ok = rows.length === 1 && Object.values(rows[0])[0] === ${JSON.stringify(INTEGRITY_OK)};`,
  "  raw.close();",
  "} catch (err) {",
  `  if (![${SQLITE_CORRUPT_CODE}, ${SQLITE_NOTADB_CODE}].includes(err.errcode & ${SQLITE_PRIMARY_CODE_MASK})) { rmSync(out, { force: true }); throw err; }`,
  "  ok = false;",
  "}",
  "put({ ok });",
].join("\n");

const resultFile = (dbPath: string): string => join(dirname(dbPath), INTEGRITY_FILE_NAME);

/** The result file as it is now: a fresh result, a live check, or undefined (none, too old, or a check that died). */
function readResult(dbPath: string): { ok: boolean } | "running" | undefined {
  let v: { pid?: unknown; ok?: unknown; at?: unknown };
  try {
    v = JSON.parse(readFileSync(resultFile(dbPath), "utf8")) as typeof v;
  } catch {
    return undefined; // no file yet, or not ours
  }
  if (typeof v !== "object" || v === null) return undefined;
  const age = typeof v.at === "number" ? Date.now() - v.at : Infinity;
  if (typeof v.ok === "boolean") return age < INTEGRITY_FRESH_MS ? { ok: v.ok } : undefined;
  return typeof v.pid === "number" && age < INTEGRITY_RUN_MAX_MS && isLive(v.pid) ? "running" : undefined;
}

/** A heal changed the store: the result of the check before it says nothing any more. */
export function forgetIntegrity(dbPath: string): void {
  rmSync(resultFile(dbPath), { force: true });
}

export async function checkIntegrity(db: DatabaseSync, dbPath: string, opts?: IntegrityOptions): Promise<Integrity> {
  const bytes = existsSync(dbPath) ? statSync(dbPath).size : 0;
  if (opts === undefined || bytes <= (opts.inlineMaxBytes ?? INTEGRITY_INLINE_MAX_BYTES)) return checkHere(db);
  const before = readResult(dbPath);
  if (before !== undefined && before !== "running") return before;
  let gone = false;
  if (before === undefined) {
    forgetIntegrity(dbPath);
    const node = nodeLaunch(opts.env); // D-R44-OC-HOSTNODE-1: a Bun host's execPath is the host binary
    const child = spawn(node.file, ["-e", CHILD, "--", dbPath, resultFile(dbPath)], { env: node.env, detached: true, stdio: "ignore", windowsHide: true });
    child.on("error", () => { gone = true; });
    child.on("exit", () => { gone = true; });
    child.unref();
  }
  for (const end = Date.now() + (opts.waitMs ?? INTEGRITY_WAIT_MS); ; await new Promise((r) => setTimeout(r, INTEGRITY_POLL_MS))) {
    const over = gone; // read before the file: a check that ended has put its result there
    const now = readResult(dbPath);
    if (now !== undefined && now !== "running") return now;
    if (over) return checkHere(db); // no Node to run it, or it could not read the store: as on a small store
    if (Date.now() >= end || opts.signal?.aborted === true) return { running: true, bytes };
  }
}
