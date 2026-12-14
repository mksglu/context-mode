// D-1457-AFTER-REPLY-1 (#1457, reported by @Lcstyle): the v10 step (CREATE INDEX over the rows already in events, about
// 30 s once on a 113k-row store) runs after a ctx_* reply, never inside a tool call or a hook. An open inside a call
// (openDb inCall) stops before it and names the path here. After the reply the MCP server, and the in-process journal of
// opencode and pi, call buildAfterReply: once the store has had no ctx_* reply for DEFERRED_STEP_DELAY_MS (a burst of
// calls, and the PostToolUse hook of the last one, write first), the step runs on a worker thread with its own
// connection, so the event loop keeps serving. A store that is gone by then (ctx_upgrade uninstall) stays gone.
// One build per db path in this process. BEGIN IMMEDIATE serializes it with every other process, and the worker reads
// user_version again under the lock, so a store another process already built stays as it is. A lock still busy after
// DB_TIMEOUT_MS is tried again, DEFERRED_STEP_TRIES times in all; then the path stays pending for the next reply.
// The writes of this process wait for the build (settled), so the main thread never sits in SQLite's busy wait.
// D-1524-RETENTION-SET-1 (#1524): the MCP server's retention runs here too, after the schema steps in the same
// transaction (markRetention): the first reply never waits for it.
import type { Worker as WorkerType } from "node:worker_threads";
import {
  DB_TIMEOUT_MS, DEFERRED_STEP_DELAY_MS, DEFERRED_STEP_TRIES, SQLITE_BUSY_CODE, SQLITE_PRIMARY_CODE_MASK,
} from "../contracts/constants.ts";
import type { RetentionStatement } from "./cleanup.ts";
import { stepsAfter } from "./schema.ts";

// The worker: plain CommonJS for `eval: true`, which Node and Bun both run without a separate file in the bundle.
const BUILD_SOURCE = `
const { workerData: w } = require("node:worker_threads");
const { existsSync } = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const db = existsSync(w.path) ? new DatabaseSync(w.path, { timeout: w.timeoutMs }) : null;
if (db !== null) try {
  for (let tried = 1; ; tried += 1) {
    try {
      db.exec("BEGIN IMMEDIATE");
      break;
    } catch (err) {
      if (tried >= w.tries || ((err && err.errcode) & w.mask) !== w.busy) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, w.waitMs);
    }
  }
  try {
    const at = db.prepare("PRAGMA user_version").get().user_version;
    if (at < w.to) {
      for (const step of w.steps) if (step.version > at) db.exec(step.sql);
      db.exec("PRAGMA user_version = " + w.to);
    }
    for (const s of w.retention) db.prepare(s.sql).run(...s.args);
    db.exec("COMMIT");
  } catch (err) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw err;
  }
} finally {
  db.close();
}
`;

const pending = new Map<string, number>(); // db path -> the version an open inside a call left it at
const retention = new Map<string, RetentionStatement[]>(); // db path -> the retention its first open planned
const timers = new Map<string, ReturnType<typeof setTimeout>>(); // waiting for a quiet DEFERRED_STEP_DELAY_MS
const running = new Map<string, Promise<void>>();

/** An open inside a call left `path` at `version`, below SCHEMA_VERSION. */
export function markPending(path: string, version: number): void {
  pending.set(path, version);
}

/** D-1524-RETENTION-SET-1: the server's first open of `path` planned this retention; it runs after a reply. */
export function markRetention(path: string, statements: RetentionStatement[]): void {
  retention.set(path, statements);
}

/** The build of `path` in this process, while it runs; it never rejects. A writer awaits it before its write. */
export function settled(path: string): Promise<void> | undefined {
  return running.get(path);
}

function build(path: string, version: number | undefined, statements: RetentionStatement[]): Promise<void> {
  const steps = version === undefined ? [] : stepsAfter(version);
  const to = steps.at(-1)?.version ?? 0; // 0: no schema step, user_version stays as it is
  return new Promise((resolve, reject) => {
    // D-CI-PERF-3: loaded only when a build runs, never on a plain open.
    const { Worker } = process.getBuiltinModule("node:worker_threads") as typeof import("node:worker_threads");
    const worker: WorkerType = new Worker(BUILD_SOURCE, {
      eval: true,
      workerData: { path, steps, to, retention: statements, timeoutMs: DB_TIMEOUT_MS, tries: DEFERRED_STEP_TRIES, waitMs: DEFERRED_STEP_DELAY_MS, busy: SQLITE_BUSY_CODE, mask: SQLITE_PRIMARY_CODE_MASK },
    });
    worker.unref(); // never keeps the process alive; an exit mid-build rolls the step back, no row is touched
    worker.once("error", reject);
    worker.once("exit", (code) => (code === 0 ? resolve() : reject(new Error("after-reply store step ended with exit code " + code))));
  });
}

/** After a ctx_* reply: run the pending step and retention of `path` on this process's own time. `report` gets a failed build. */
export function buildAfterReply(path: string, report: (err: unknown) => void): void {
  if ((!pending.has(path) && !retention.has(path)) || running.has(path)) return;
  clearTimeout(timers.get(path)); // each reply starts the quiet wait again
  const timer = setTimeout(() => {
    timers.delete(path);
    const version = pending.get(path);
    const statements = retention.get(path);
    if (version === undefined && statements === undefined) return;
    const done = build(path, version, statements ?? []).then(
      () => {
        pending.delete(path); // an open during the build saw the old version
        retention.delete(path);
      },
      (err: unknown) => {
        report(err); // the path and its retention stay pending: the next reply tries again
      },
    );
    running.set(path, done.finally(() => running.delete(path)));
  }, DEFERRED_STEP_DELAY_MS);
  timer.unref();
  timers.set(path, timer);
}
