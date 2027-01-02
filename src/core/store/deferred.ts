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
// D-1524-RETENTION-SET-1 (#1524), #1424 D-1424-UPKEEP-1: the store upkeep (retention, index merge, free space) runs here
// too, after the schema steps (markUpkeep): no reply waits for it. It is a list of short slices on its own worker thread
// (store/upkeep.ts); a writer of this process waits for the slice that runs, not for the whole job.
import type { Worker as WorkerType } from "node:worker_threads";
const { unlinkSync } = process.getBuiltinModule("node:fs") as typeof import("node:fs"); // D-CI-PERF-3
import {
  DB_REWRITE_SUFFIX, DB_TIMEOUT_MS, DEFERRED_STEP_DELAY_MS, DEFERRED_STEP_TRIES, SQLITE_BUSY_CODE, SQLITE_PRIMARY_CODE_MASK,
} from "../contracts/constants.ts";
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
    db.exec("COMMIT");
  } catch (err) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw err;
  }
} finally {
  db.close();
}
`;

/** What the upkeep of a store needs from here. */
export interface StoreTurn {
  /** `slice` takes the write lock: a writer of this process waits for it. `stop` ends it early, for a writer that waits. */
  hold(slice: Promise<unknown>, stop?: () => void): void;
  /** Resolves once the store has had no ctx_* reply for `ms`. */
  quiet(ms: number): Promise<void>;
}
/** Resolves with what is left for a later reply, if anything. */
export type Upkeep = (turn: StoreTurn) => Promise<Upkeep | void>;

const pending = new Map<string, number>(); // db path -> the version an open inside a call left it at
const upkeeps = new Map<string, Upkeep>(); // db path -> the upkeep an open or a purge asked for
const active = new Set<string>(); // db path -> its steps or its upkeep run now
const timers = new Map<string, ReturnType<typeof setTimeout>>(); // waiting for a quiet DEFERRED_STEP_DELAY_MS
const running = new Map<string, { done: Promise<void>; stop?: () => void }>();
const lastReply = new Map<string, number>(); // db path -> when its last ctx_* reply went out (performance.now)

/** An open inside a call left `path` at `version`, below SCHEMA_VERSION. */
export function markPending(path: string, version: number): void {
  pending.set(path, version);
}

/** D-1524-RETENTION-SET-1: run this upkeep of `path` after the next reply. */
export function markUpkeep(path: string, job: Upkeep): void {
  upkeeps.set(path, job);
}

/** #1424 D-1424-UPKEEP-1: ends the one VACUUM of an old store in another process, which looks for this file all along
 *  (store/upkeep.ts). For a process with no owner file: an in-process host, the run wrapper, a hook. True: one ends now. */
export function stopRewrite(path: string): boolean {
  try {
    unlinkSync(path + DB_REWRITE_SUFFIX);
    return true;
  } catch {
    return false; // no file, as nearly always; or it stays, and this writer waits for the lock, as for any other writer
  }
}

/** The build, or the upkeep slice, of `path` that holds the write lock in this process now; it never rejects. A writer
 *  awaits it before its write; a slice that can end early does. What follows that slice at once (the VACUUM its mark) ends too. */
export function settled(path: string): Promise<void> | undefined {
  stopRewrite(path);
  const now = running.get(path);
  now?.stop?.();
  return now?.done.then(() => settled(path));
}

function build(path: string, version: number): Promise<void> {
  const steps = stepsAfter(version);
  const to = steps.at(-1)?.version ?? 0; // 0: no schema step, user_version stays as it is
  return new Promise((resolve, reject) => {
    // D-CI-PERF-3: loaded only when a build runs, never on a plain open.
    const { Worker } = process.getBuiltinModule("node:worker_threads") as typeof import("node:worker_threads");
    const worker: WorkerType = new Worker(BUILD_SOURCE, {
      eval: true,
      workerData: { path, steps, to, timeoutMs: DB_TIMEOUT_MS, tries: DEFERRED_STEP_TRIES, waitMs: DEFERRED_STEP_DELAY_MS, busy: SQLITE_BUSY_CODE, mask: SQLITE_PRIMARY_CODE_MASK },
    });
    worker.unref(); // never keeps the process alive; an exit mid-build rolls the step back, no row is touched
    worker.once("error", reject);
    worker.once("exit", (code) => (code === 0 ? resolve() : reject(new Error("after-reply store step ended with exit code " + code))));
  });
}

// A writer waits for `work`; its failure is the job's to report.
function hold(path: string, work: Promise<unknown>, stop?: () => void): void {
  const done: Promise<void> = work.then(() => {}, () => {}).finally(() => { if (running.get(path)?.done === done) running.delete(path); });
  running.set(path, { done, ...(stop === undefined ? {} : { stop }) });
}

async function quiet(path: string, ms: number): Promise<void> {
  for (;;) {
    const left = (lastReply.get(path) ?? Number.NEGATIVE_INFINITY) + ms - performance.now();
    if (left <= 0) return;
    await new Promise<void>((resolve) => { setTimeout(resolve, left).unref(); });
  }
}

async function run(path: string): Promise<void> {
  const version = pending.get(path);
  if (version !== undefined) {
    const work = build(path, version);
    hold(path, work);
    await work;
    pending.delete(path); // an open during the build saw the old version
  }
  for (let job = upkeeps.get(path); job !== undefined; ) {
    const left = await job({ hold: (slice, stop) => hold(path, slice, stop), quiet: (ms) => quiet(path, ms) });
    const now = upkeeps.get(path);
    if (now !== job) {
      job = now; // a purge asked again meanwhile, and it may have been the last call
      continue;
    }
    if (left === undefined) upkeeps.delete(path);
    else upkeeps.set(path, left);
    return;
  }
}

/** After a ctx_* reply: run the pending step and the upkeep of `path` on this process's own time. `report` gets a failure. */
export function buildAfterReply(path: string, report: (err: unknown) => void): void {
  lastReply.set(path, performance.now());
  if ((!pending.has(path) && !upkeeps.has(path)) || active.has(path)) return;
  clearTimeout(timers.get(path)); // each reply starts the quiet wait again
  const timer = setTimeout(() => {
    timers.delete(path);
    active.add(path);
    // A failure leaves the path and its upkeep pending: the next reply tries again.
    void run(path).catch(report).finally(() => active.delete(path));
  }, DEFERRED_STEP_DELAY_MS);
  timer.unref();
  timers.set(path, timer);
}
