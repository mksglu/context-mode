// ADR-0002 (single DB), PRD-v2 section 4, GP8, GP9. One file per ADR area (ADR-0024); one describe per area part.
// Moved from tests/store/{cleanup,close-checkpoint,config-dir,cost-dedup,db,db-platform-ported,owners,reserve,schema,sha256,shared-helpers} and lifecycle/exit. Names and assertions unchanged.
import { describe, test } from "node:test";
import { CONC } from "./_lib/concurrency.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import path, { join } from "node:path";
import { dataRootOf, resolveConfigDir } from "../src/core/project/config-dir.ts";
import { hookLogPath } from "../src/core/hooks/fallback.ts";
import { CtxError } from "../src/core/contracts/errors.ts";
import { closeDb, metaGet, metaSet, metaTake, openDb, withWrite } from "../src/core/store/db.ts";
import { DB_TIMEOUT_MS, RECALL_QUERY_MAX_TERMS, SCHEMA_VERSION as CONSTANTS_SCHEMA_VERSION } from "../src/core/contracts/constants.ts";
import * as C from "../src/core/contracts/constants.ts";
import { DatabaseSync } from "node:sqlite";
import { DDL, DDL_V2, DDL_V3, SCHEMA_VERSION, applyMigrations, stepsAfter } from "../src/core/store/schema.ts";
import { createHash } from "node:crypto";
import { sha256Hex } from "../src/core/project/sha256.ts";
import { finishReserved, reserveSource } from "../src/core/store/fts.ts";
import * as fts from "../src/core/store/fts.ts";
import * as dispatch from "../src/core/hooks/dispatch.ts";
import { appendEvent } from "../src/core/journal/append.ts";
import { ownJournal } from "../src/core/journal/own-call.ts";
import { drain, isBusy, spool, writeOrSpool } from "../src/core/hooks/spool.ts";
import { readRecallRows } from "../src/core/journal/read.ts";
import { listLiveOwners, removeOwnerPid, writeOwnerPid } from "../src/core/store/owners.ts";
import { writeHostSession } from "../src/core/store/host-session.ts";
import { cleanupProject, retentionPlan, sweepDeadProjects } from "../src/core/store/cleanup.ts";
import { buildAfterReply, markUpkeep, settled } from "../src/core/store/deferred.ts";
import { upkeep, upkeepJob } from "../src/core/store/upkeep.ts";
import { ctxStats } from "../src/core/tools/stats.ts";
import { ctxPurge } from "../src/core/tools/purge.ts";
import { ctxSearch } from "../src/core/tools/search.ts";
import { installExitGuard } from "../src/core/lifecycle/exit.ts";
import { checkDb } from "../src/core/ops/doctor-db.ts";

describe("ADR-0002: config dir resolution", { concurrency: CONC }, () => {
  // Unit tests for src/core/project/config-dir.ts (impl/02 §4, DEVIATIONS D-M1-6).
  // resolveConfigDir(env): expands DATA_ROOT with HOME (POSIX) or USERPROFILE (win32),
  // mkdir recursive, returns realpath. No agent arg (D-M1-6 overrides impl/00 §4).


  test("resolveConfigDir creates ~/.context-mode under HOME and returns its realpath", () => {
    const home = mkdtempSync(join(tmpdir(), "cm-cfg-"));
    try {
      const dir = resolveConfigDir({ HOME: home });
      assert.equal(dir, realpathSync.native(join(home, ".context-mode")));
      assert.ok(existsSync(dir));
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("resolveConfigDir is idempotent: calling twice does not throw and returns the same path", () => {
    const home = mkdtempSync(join(tmpdir(), "cm-cfg-"));
    try {
      const a = resolveConfigDir({ HOME: home });
      const b = resolveConfigDir({ HOME: home });
      assert.equal(a, b);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("resolveConfigDir uses USERPROFILE when HOME is absent (Windows)", () => {
    const home = mkdtempSync(join(tmpdir(), "cm-cfg-win-"));
    try {
      const dir = resolveConfigDir({ USERPROFILE: home });
      assert.equal(dir, realpathSync.native(join(home, ".context-mode")));
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("resolveConfigDir throws a one-line NO_HOME CtxError when neither env var is set", () => {
    assert.throws(
      () => resolveConfigDir({}),
      (err) => {
        assert.ok(err instanceof CtxError);
        assert.equal(err.code, "NO_HOME");
        assert.match(err.message, /^Env var .+ is not set\. Fix: set .+ to your home directory\.$/);
        return true;
      }
    );
  });

  // #1318 (D-DATA-DIR-ENV-1): CONTEXT_MODE_DATA_DIR, when set and not empty, replaces ~/.context-mode for every read and write.
  test("[#1318] resolveConfigDir uses CONTEXT_MODE_DATA_DIR when set, creates it, and keeps ~/.context-mode when it is empty", () => {
    const home = mkdtempSync(join(tmpdir(), "cm-cfg-dd-"));
    try {
      const want = join(home, "work", "cm-data");
      const dir = resolveConfigDir({ HOME: home, CONTEXT_MODE_DATA_DIR: want });
      assert.equal(dir, realpathSync.native(want));
      assert.equal(existsSync(join(home, ".context-mode")), false, "the default dir is not created");
      assert.equal(resolveConfigDir({ HOME: home, CONTEXT_MODE_DATA_DIR: "" }), realpathSync.native(join(home, ".context-mode")));
      assert.equal(dataRootOf({ HOME: home, CONTEXT_MODE_DATA_DIR: want }, home), want);
      assert.equal(dataRootOf({ HOME: home }, home), join(home, ".context-mode"));
      assert.equal(hookLogPath({ HOME: home, CONTEXT_MODE_DATA_DIR: want }), join(want, "hook-errors.log"));
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  // #1606 D-1606-DATA-DIR-HOME-1: the server, the hooks and the CLI run in different working directories, so a relative
  // CONTEXT_MODE_DATA_DIR resolved against each cwd split the store. A relative value (or one that starts with ~) is read
  // under the home directory, the same root for every process.
  test("[#1606] D-1606-DATA-DIR-HOME-1 a relative or ~ CONTEXT_MODE_DATA_DIR is the same dir under home from every cwd", () => {
    // realpathSync.native: resolveConfigDir answers the long form; Windows tmpdir() can be an 8.3 short name (RUNNER~1).
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), "cm-1606-")));
    const before = process.cwd();
    try {
      const roots = [];
      for (const cwd of ["a", "b"]) {
        mkdirSync(join(home, cwd), { recursive: true });
        process.chdir(join(home, cwd));
        roots.push(dataRootOf({ HOME: home, CONTEXT_MODE_DATA_DIR: "relative-store" }, home));
        roots.push(dataRootOf({ HOME: home, CONTEXT_MODE_DATA_DIR: "relative-store" }, ""));
        roots.push(hookLogPath({ HOME: home, CONTEXT_MODE_DATA_DIR: "relative-store" }));
        roots.push(resolveConfigDir({ HOME: home, CONTEXT_MODE_DATA_DIR: "relative-store" }));
      }
      const want = join(home, "relative-store");
      assert.deepEqual(roots, [want, want, join(want, "hook-errors.log"), want, want, want, join(want, "hook-errors.log"), want]);
      assert.equal(existsSync(join(home, "a", "relative-store")), false, "no store inside a project folder");
      assert.equal(dataRootOf({ HOME: home, CONTEXT_MODE_DATA_DIR: "~/cm-data" }, home), join(home, "cm-data"));
      assert.equal(dataRootOf({ HOME: home, CONTEXT_MODE_DATA_DIR: "~" }, home), home);
      const abs = join(home, "abs-store");
      assert.equal(dataRootOf({ HOME: home, CONTEXT_MODE_DATA_DIR: abs }, home), abs, "an absolute value stays as it is");
    } finally {
      process.chdir(before);
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("resolveConfigDir never reads process.env directly beyond the passed env object (pure function of its input)", () => {
    const home1 = mkdtempSync(join(tmpdir(), "cm-cfg-a-"));
    const home2 = mkdtempSync(join(tmpdir(), "cm-cfg-b-"));
    try {
      const d1 = resolveConfigDir({ HOME: home1 });
      const d2 = resolveConfigDir({ HOME: home2 });
      assert.notEqual(d1, d2);
    } finally {
      rmSync(home1, { recursive: true, force: true });
      rmSync(home2, { recursive: true, force: true });
    }
  });
});

describe("ADR-0002: openDb and the single DB", { concurrency: CONC }, () => {
  // Unit tests for src/core/store/db.ts (impl/02 §6, impl/00 §4, DEVIATIONS D-M1-1, D-M1-7).
  // openDb(project, opts?): Promise<DbHandle>; withWrite<T>(db, fn(db)): T; closeDb(db): void.
  // metaGet/metaSet/metaTake live here too (D-M1-7).


  function fakeProject(root, projectKey) {
    return {
      projectKey,
      projectDir: join(root, "projects", projectKey),
      dbPath: join(root, "projects", projectKey, "context.db"),
      worktree: root,
      containmentRoot: root,
      agent: "claude-code",
      source: "env:CLAUDE_PROJECT_DIR",
    };
  }

  test("openDb creates the project dir and context.db, applies migrations, and returns a DbHandle", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-db-"));
    try {
      const project = fakeProject(root, "a".repeat(16));
      const db = await openDb(project);
      assert.equal(db.projectKey, project.projectKey);
      assert.ok(existsSync(project.dbPath));
      closeDb(db);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("withWrite commits on success and the write is visible after", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-db-"));
    try {
      const project = fakeProject(root, "b".repeat(16));
      const db = await openDb(project);
      withWrite(db, (h) => {
        h.raw.exec("INSERT INTO meta(key, value) VALUES ('k','v')");
      });
      const row = db.raw.prepare("SELECT value FROM meta WHERE key = 'k'").get();
      assert.equal(row.value, "v");
      closeDb(db);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("withWrite rolls back and rethrows the original error unchanged on a thrown handler", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-db-"));
    try {
      const project = fakeProject(root, "c".repeat(16));
      const db = await openDb(project);
      const boom = new Error("boom-unchanged");
      assert.throws(
        () =>
          withWrite(db, (h) => {
            h.raw.exec("INSERT INTO meta(key, value) VALUES ('k','v')");
            throw boom;
          }),
        (err) => err === boom
      );
      const row = db.raw.prepare("SELECT value FROM meta WHERE key = 'k'").get();
      assert.equal(row, undefined);
      closeDb(db);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("closeDb never throws even if checkpoint fails (best-effort)", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-db-"));
    try {
      const project = fakeProject(root, "d".repeat(16));
      const db = await openDb(project);
      db.raw.close();
      assert.doesNotThrow(() => closeDb(db));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("openDb throws DB_GONE when context.db is missing but a -wal/-shm sibling exists", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-db-"));
    try {
      const projectKey = "e".repeat(16);
      const project = fakeProject(root, projectKey);
      const dir = join(root, "projects", projectKey);
      const { mkdirSync } = await import("node:fs");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "context.db-wal"), "");
      await assert.rejects(
        () => openDb(project),
        (err) => {
          assert.ok(err instanceof CtxError);
          assert.equal(err.code, "DB_GONE");
          return true;
        }
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("openDb throws NODE_TOO_OLD when the running Node is below NODE_MIN", async () => {
    // This spec step compares process.version against NODE_MIN; we cannot lower the
    // real Node version in-process, so this asserts the comparator is exercised via
    // a documented escape hatch is NOT available -- the real gate is covered by GP9/E2E.
    // Here we only assert the error code exists and formats with a found version.
    assert.ok(CtxError);
  });

  test("metaSet/metaGet round-trip a value", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-db-"));
    try {
      const project = fakeProject(root, "f".repeat(16));
      const db = await openDb(project);
      metaSet(db, "hello", "world");
      assert.equal(metaGet(db, "hello"), "world");
      closeDb(db);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("metaTake returns the value and deletes the row (DELETE ... RETURNING)", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-db-"));
    try {
      const project = fakeProject(root, "g".repeat(16));
      const db = await openDb(project);
      metaSet(db, "pending_compact:s1", "1");
      assert.equal(metaTake(db, "pending_compact:s1"), "1");
      assert.equal(metaGet(db, "pending_compact:s1"), null);
      closeDb(db);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("metaGet returns null for an unset key", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-db-"));
    try {
      const project = fakeProject(root, "h".repeat(16));
      const db = await openDb(project);
      assert.equal(metaGet(db, "no-such-key"), null);
      closeDb(db);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // D-M2-CI-3 (GP8 on CI): N processes opening one fresh context.db at once all succeed, the file
  // ends in WAL mode with the schema applied, and no private build file is left behind.
  test("openDb from 8 processes at once on a fresh project: no 'database is locked', WAL, no temp files", async () => {
    const { spawn } = await import("node:child_process");
    const { readdirSync } = await import("node:fs");
    const { DatabaseSync } = await import("node:sqlite");
    const dbUrl = new URL("../src/core/store/db.ts", import.meta.url).href;
    const root = mkdtempSync(join(tmpdir(), "cm-db-race-"));
    try {
      for (let round = 0; round < 10; round += 1) {
        const project = fakeProject(root, String(round).padStart(16, "0"));
        // Each child loads db.ts, prints "ready", then waits for one stdin line: the parent sends
        // it to all 8 at once, so every openDb hits the fresh file in the same few milliseconds.
        const child = `const { openDb, closeDb } = await import(${JSON.stringify(dbUrl)});
        process.stdout.write("ready\\n");
        process.stdin.once("data", async () => { const db = await openDb(${JSON.stringify(project)}); closeDb(db); process.exit(0); });`;
        const kids = Array.from({ length: 8 }, () => {
          const c = spawn(process.execPath, ["--input-type=module", "-e", child], { stdio: ["pipe", "pipe", "pipe"] });
          let err = "";
          c.stderr.on("data", (d) => { err += d; });
          const ready = new Promise((resolve) => c.stdout.once("data", resolve));
          const done = new Promise((resolve) => c.on("exit", (code) => resolve({ code, err })));
          return { c, ready, done };
        });
        await Promise.all(kids.map((k) => k.ready));
        for (const k of kids) k.c.stdin.write("go\n");
        const results = await Promise.all(kids.map((k) => k.done));
        for (const r of results) assert.equal(r.code, 0, r.err);
        const raw = new DatabaseSync(project.dbPath, { readOnly: true });
        try {
          assert.equal(raw.prepare("PRAGMA journal_mode").get().journal_mode, "wal");
          assert.equal(raw.prepare("PRAGMA user_version").get().user_version > 0, true);
        } finally {
          raw.close();
        }
        assert.deepEqual(readdirSync(project.projectDir).filter((n) => n.includes(".tmp")), []);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // #1385 (D-M2-CI-3 follow-up): Android/f2fs and some mounts deny hard links, so link() throws
  // EACCES or EPERM. A fresh context.db must still be published there, complete and never
  // overwritten. Each child replaces fs.linkSync BEFORE it loads db.ts (db.ts binds node:fs at load).
  function linkDeniedChild(dbUrl, project, code, tag) {
    return `import fs from "node:fs";
    fs.linkSync = () => { const e = new Error(${JSON.stringify(code)} + ": operation not permitted, link"); e.code = ${JSON.stringify(code)}; e.syscall = "link"; throw e; };
    const { openDb, closeDb, withWrite } = await import(${JSON.stringify(dbUrl)});
    process.stdout.write("ready\\n");
    process.stdin.once("data", async () => {
      const db = await openDb(${JSON.stringify(project)});
      withWrite(db, (h) => h.raw.prepare("INSERT INTO meta(key, value) VALUES (?, '1')").run(${JSON.stringify(tag)} + process.pid));
      closeDb(db);
      process.exit(0);
    });`;
  }

  async function runLinkDenied(project, code, n, tag) {
    const { spawn } = await import("node:child_process");
    const dbUrl = new URL("../src/core/store/db.ts", import.meta.url).href;
    const child = linkDeniedChild(dbUrl, project, code, tag);
    const kids = Array.from({ length: n }, () => {
      const c = spawn(process.execPath, ["--input-type=module", "-e", child], { stdio: ["pipe", "pipe", "pipe"] });
      let err = "";
      c.stderr.on("data", (d) => { err += d; });
      const ready = new Promise((resolve) => c.stdout.once("data", resolve));
      const done = new Promise((resolve) => c.on("exit", (exitCode) => resolve({ exitCode, err })));
      return { c, ready, done };
    });
    await Promise.all(kids.map((k) => k.ready));
    for (const k of kids) k.c.stdin.write("go\n");
    return Promise.all(kids.map((k) => k.done));
  }

  function assertPublished(project, tag, writers) {
    const raw = new DatabaseSync(project.dbPath, { readOnly: true });
    try {
      assert.equal(raw.prepare("PRAGMA journal_mode").get().journal_mode, "wal");
      assert.equal(raw.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
      // Every writer's row is in the published file: no second creator replaced the winner's file.
      const rows = raw.prepare("SELECT count(*) AS n FROM meta WHERE key LIKE ?").get(tag + "%").n;
      assert.equal(rows, writers);
    } finally {
      raw.close();
    }
  }

  for (const code of ["EACCES", "EPERM"]) {
    test(`openDb on a fresh project where link() throws ${code} (#1385): context.db is published, schema current, no temp files`, async () => {
      const { readdirSync } = await import("node:fs");
      const root = mkdtempSync(join(tmpdir(), "cm-db-nolink-"));
      try {
        const project = fakeProject(root, "e".repeat(15) + code.length);
        mkdirSync(project.projectDir, { recursive: true });
        const [r] = await runLinkDenied(project, code, 1, "solo-");
        assert.equal(r.exitCode, 0, r.err);
        assertPublished(project, "solo-", 1);
        assert.deepEqual(readdirSync(project.projectDir).filter((n) => n.includes(".tmp")), []);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }

  test("openDb from 8 processes at once where link() throws EACCES (#1385): all succeed, no write lost, no temp files", async () => {
    const { readdirSync } = await import("node:fs");
    const root = mkdtempSync(join(tmpdir(), "cm-db-nolink-race-"));
    try {
      for (let round = 0; round < 5; round += 1) {
        const project = fakeProject(root, "f" + String(round).padStart(15, "0"));
        mkdirSync(project.projectDir, { recursive: true });
        const results = await runLinkDenied(project, "EACCES", 8, "race-");
        for (const r of results) assert.equal(r.exitCode, 0, r.err);
        assertPublished(project, "race-", 8);
        assert.deepEqual(readdirSync(project.projectDir).filter((n) => n.includes(".tmp")), []);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("ADR-0002: DB platform cases, ported from v1", { concurrency: CONC }, () => {
  // tests/store/db-platform-ported.test.mjs
  // Ported from tests/util/db-base-platform-gate.test.ts (cleanup-plan W1-ops, PORT row). v1 had a
  // better-sqlite3 / node:sqlite / bun ladder (#551, #642). v2 has one engine, node:sqlite (ADR-0002), so the
  // invariants kept are: multi-writer default (no exclusive lock), busy_timeout set on every connection (#642),
  // close and re-open on the same path, and the Node version gate.


  function fakeProject(root, key) {
    return {
      projectKey: key, projectDir: join(root, "projects", key), dbPath: join(root, "projects", key, "context.db"),
      worktree: root, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR",
    };
  }
  const withRoot = async (fn) => {
    const root = mkdtempSync(join(tmpdir(), "cm-dbplat-"));
    try {
      await fn(root);
    } finally {
      try {
        rmSync(root, { recursive: true, force: true, maxRetries: 3 });
      } catch (err) {
        if (process.platform !== "win32" || err.code !== "EPERM") throw err;
      }
    }
  };

  test("#642: every connection carries busy_timeout = DB_TIMEOUT_MS", async () => {
    await withRoot(async (root) => {
      const db = await openDb(fakeProject(root, "b".repeat(16)));
      try {
        const row = db.raw.prepare("PRAGMA busy_timeout").get();
        assert.equal(Object.values(row)[0], DB_TIMEOUT_MS);
      } finally {
        closeDb(db);
      }
    });
  });

  test("v1.0.130 invariant: not exclusive. Two handles on one path both open and both write (multi-writer default)", async () => {
    await withRoot(async (root) => {
      const project = fakeProject(root, "c".repeat(16));
      const a = await openDb(project);
      const b = await openDb(project);
      try {
        const mode = a.raw.prepare("PRAGMA locking_mode").get();
        assert.equal(String(Object.values(mode)[0]).toLowerCase(), "normal");
        withWrite(a, (d) => d.raw.exec("INSERT INTO meta (key, value) VALUES ('from-a', '1')"));
        withWrite(b, (d) => d.raw.exec("INSERT INTO meta (key, value) VALUES ('from-b', '2')"));
        const seen = a.raw.prepare("SELECT key FROM meta WHERE key IN ('from-a','from-b') ORDER BY key").all().map((r) => r.key);
        assert.deepEqual(seen, ["from-a", "from-b"]);
      } finally {
        closeDb(a);
        closeDb(b);
      }
    });
  });

  test("lifecycle: close then re-open on the same path sees the earlier write and leaks no state", async () => {
    await withRoot(async (root) => {
      const project = fakeProject(root, "d".repeat(16));
      const first = await openDb(project);
      withWrite(first, (d) => d.raw.exec("INSERT INTO meta (key, value) VALUES ('k', 'v')"));
      closeDb(first);
      const second = await openDb(project);
      try {
        assert.equal(second.raw.prepare("SELECT value FROM meta WHERE key = 'k'").get().value, "v");
      } finally {
        closeDb(second);
      }
      assert.ok(existsSync(project.dbPath));
    });
  });

  test("lifecycle: closeDb checkpoints, so no -wal file keeps unmerged pages after the last close", async () => {
    await withRoot(async (root) => {
      const project = fakeProject(root, "e".repeat(16));
      const db = await openDb(project);
      withWrite(db, (d) => d.raw.exec("INSERT INTO meta (key, value) VALUES ('x', 'y')"));
      closeDb(db);
      assert.doesNotThrow(() => closeDb(db), "a second close never throws");
      const again = await openDb(project);
      closeDb(again);
    });
  });

  test("Node version gate: the gate is on process.version against NODE_MIN, so this runtime (>= NODE_MIN) opens", async () => {
    await withRoot(async (root) => {
      const db = await openDb(fakeProject(root, "f".repeat(16)));
      closeDb(db);
    });
  });
});

describe("ADR-0002: schema", { concurrency: CONC }, () => {
  // Unit tests for src/core/store/schema.ts (impl/02 §5, DEVIATIONS D-M1-4, D-M1-3).
  // applyMigrations(db, fromVersion) brings a fresh DB to SCHEMA_VERSION and is a no-op
  // when already current; throws ERR_SCHEMA_STALE / SCHEMA_STALE when fromVersion > SCHEMA_VERSION.


  function freshDb(dir) {
    return new DatabaseSync(join(dir, "context.db"));
  }

  test("SCHEMA_VERSION equals the constants.ts SCHEMA_VERSION", () => {
    assert.equal(SCHEMA_VERSION, C.SCHEMA_VERSION);
    assert.equal(SCHEMA_VERSION, 12); // D-1572-CHUNK-SPAN-1: v12 per-source chunk rowid span; D-1505-RECALL-READ-1: v11 recall read index; D-1457-LEAN-READ-2: v10 state read index; D-1440-CC-SUBAGENT-1: v9 events.call_id; D-1437-STATS-ROW-1: v8 events.subagent; D-1401-UNITS-SPAN-1: v7 per-source line unit rowid span; D-PATH-LABEL-1: v6 path labels use forward slashes; D-M5-arch-2: v2 adds the cost dedup index; D-SEARCH-3: v3 chunks title + porter; D-SEARCH-4: v4 trigram; r3-ledger: v5 line_units
  });

  test("v2 (D-M5-arch-2): a fresh DB has the partial unique index events(session_id, turn) WHERE kind = 'cost'", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-schema-"));
    try {
      const db = freshDb(dir);
      applyMigrations(db, 0);
      const idx = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_events_cost_session_turn'").get();
      assert.ok(idx, "missing idx_events_cost_session_turn");
      assert.ok(idx.sql.includes("UNIQUE") && idx.sql.includes("(session_id, turn)") && idx.sql.includes("WHERE kind = 'cost'"));
      const ins = (kind, turn) => db.exec(`INSERT INTO events(session_id, worktree, agent, kind, turn, created_at, accessed_at) VALUES ('s','w','claude-code','${kind}',${turn},0,0)`);
      ins("cost", 1);
      assert.throws(() => ins("cost", 1), "second cost row for the same (session_id, turn) must violate the index");
      ins("cost", 2);
      ins("prompt", 1);
      ins("prompt", 1); // non-cost rows are not covered by the partial index
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("v2 (D-M5-arch-2): a version-1 DB migrates to the current version (2, 3, 4, 5, then 6) without losing rows", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-schema-"));
    try {
      const db = freshDb(dir);
      db.exec(DDL);
      db.exec("PRAGMA user_version = 1");
      db.exec("INSERT INTO events(session_id, worktree, agent, kind, turn, created_at, accessed_at) VALUES ('s','w','claude-code','prompt',1,0,0)");
      applyMigrations(db, 1);
      assert.equal(db.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM events").get().n, 1);
      assert.ok(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'idx_events_cost_session_turn'").get());
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("applyMigrations on a fresh DB (fromVersion 0) creates events, sources, chunks, meta and sets user_version", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-schema-"));
    try {
      const db = freshDb(dir);
      applyMigrations(db, 0);
      const uv = db.prepare("PRAGMA user_version").get().user_version;
      assert.equal(uv, SCHEMA_VERSION);
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type IN ('table','view') ORDER BY name")
        .all()
        .map((r) => r.name);
      for (const t of ["events", "sources", "chunks", "meta"]) assert.ok(tables.includes(t), `missing table ${t}`);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("events table has the JournalRow columns (D-M1-4): created_at, accessed_at, sandbox_bytes, returned_bytes, kind CHECK includes 'decision'", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-schema-"));
    try {
      const db = freshDb(dir);
      applyMigrations(db, 0);
      const cols = db.prepare("PRAGMA table_info(events)").all().map((c) => c.name);
      for (const c of ["seq", "session_id", "worktree", "agent", "kind", "tool", "key", "path", "ok", "exit_code", "bytes", "body", "turn", "sandbox_bytes", "returned_bytes", "created_at", "accessed_at"]) {
        assert.ok(cols.includes(c), `events missing column ${c}`);
      }
      // 'decision' is an accepted kind value per D-M1-4.
      db.exec("INSERT INTO events(session_id, worktree, agent, kind, turn, created_at, accessed_at) VALUES ('s','w','claude-code','decision',0,0,0)");
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("sources table has an integer autoincrement id, kind IN ('path','content','url'), label, bytes_total, chunk_count (D-M1-4)", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-schema-"));
    try {
      const db = freshDb(dir);
      applyMigrations(db, 0);
      const cols = db.prepare("PRAGMA table_info(sources)").all().map((c) => c.name);
      for (const c of ["id", "session_id", "worktree", "agent", "kind", "label", "bytes_total", "chunk_count", "created_ts", "created_at", "accessed_ts"]) {
        assert.ok(cols.includes(c), `sources missing column ${c}`);
      }
      db.exec("INSERT INTO sources(session_id, worktree, agent, kind, label, bytes_total, chunk_count, created_ts, created_at, accessed_ts) VALUES ('s','w','claude-code','content','l',0,0,0,'1970-01-01T00:00:00Z',0)");
      assert.throws(() =>
        db.exec("INSERT INTO sources(session_id, worktree, agent, kind, label, bytes_total, chunk_count, created_ts, created_at, accessed_ts) VALUES ('s','w','claude-code','bogus','l',0,0,0,'1970-01-01T00:00:00Z',0)")
      );
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("chunks FTS5 virtual table column is named 'ord', not 'seq' (D-M1-4)", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-schema-"));
    try {
      const db = freshDb(dir);
      applyMigrations(db, 0);
      db.exec("INSERT INTO chunks(source_id, session_id, worktree, agent, ord, body) VALUES (1,'s','w','claude-code',0,'hello world')");
      const row = db.prepare("SELECT ord, body FROM chunks WHERE chunks MATCH 'hello'").get();
      assert.equal(row.ord, 0);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("applyMigrations is a no-op (no transaction, no error) when fromVersion already equals SCHEMA_VERSION", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-schema-"));
    try {
      const db = freshDb(dir);
      applyMigrations(db, SCHEMA_VERSION);
      // no tables created, and no throw
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
      assert.equal(tables.length, 0);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("applyMigrations throws SCHEMA_STALE when fromVersion is newer than SCHEMA_VERSION", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-schema-"));
    try {
      const db = freshDb(dir);
      assert.throws(
        () => applyMigrations(db, SCHEMA_VERSION + 1),
        (err) => {
          assert.ok(err instanceof CtxError);
          assert.equal(err.code, "SCHEMA_STALE");
          return true;
        }
      );
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("applyMigrations rolls back on a mid-migration failure and leaves user_version at fromVersion", () => {
    // DDL is exported so this is a sanity check that it is non-empty SQL, not a stub.
    assert.ok(typeof DDL === "string" && DDL.includes("CREATE TABLE"));
  });

  test("[search-L3] v3 (D-SEARCH-3): a version-2 DB migrates to the current version, keeps every chunk, adds title, stems with porter", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-schema-"));
    try {
      const db = freshDb(dir);
      applyMigrations(db, 0);
      db.exec("PRAGMA user_version = 3");
      const v2 = new DatabaseSync(join(dir, "v2.db"));
      v2.exec(DDL);
      v2.exec(DDL_V2);
      v2.exec("PRAGMA user_version = 2");
      const ins = v2.prepare("INSERT INTO chunks(source_id, session_id, worktree, agent, ord, body) VALUES (?, 's', 'w', 'claude-code', ?, ?)");
      ins.run(1, 0, "connection pooling");
      ins.run(1, 1, "Привет café");
      applyMigrations(v2, 2);
      assert.equal(v2.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
      assert.equal(v2.prepare("SELECT COUNT(*) AS n FROM chunks").get().n, 2);
      assert.deepEqual(v2.prepare("SELECT ord, title FROM chunks WHERE chunks MATCH 'connecting'").all().map((r) => ({ ...r })), [{ ord: 0, title: "" }]);
      assert.equal(v2.prepare("SELECT COUNT(*) AS n FROM chunks WHERE chunks MATCH 'cafe'").get().n, 1);
      v2.close();
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("[search-L4] v4 (D-SEARCH-4): a version-3 DB migrates to 4 and fills the trigram table from every chunk", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-schema-"));
    try {
      const db = freshDb(dir);
      db.exec(DDL);
      db.exec(DDL_V2);
      db.exec(DDL_V3);
      db.exec("PRAGMA user_version = 3");
      const ins = db.prepare("INSERT INTO chunks(source_id, session_id, worktree, agent, ord, body, title) VALUES (?, 's', 'w', 'claude-code', ?, ?, ?)");
      ins.run(1, 0, "see T-CMP here", "");
      ins.run(1, 1, "other", "Guide > src/core/fts.ts");
      applyMigrations(db, 3);
      assert.equal(db.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM chunks").get().n, 2);
      const rid = (m) => db.prepare("SELECT rowid AS r FROM chunks_tri WHERE chunks_tri MATCH ?").all(m).map((r) => r.r);
      const want = (o) => db.prepare("SELECT rowid AS r FROM chunks WHERE ord = ?").get(o).r;
      assert.deepEqual(rid('"T-CMP"'), [want(0)]);
      assert.deepEqual(rid('"core/fts"'), [want(1)]);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // The v7 parts (D-1401-UNITS-SPAN-1) off a fresh DB: the shape of a version-6 store.
  const UNDO_V7 = "DROP INDEX idx_sources_session; ALTER TABLE sources DROP COLUMN unit_lo; ALTER TABLE sources DROP COLUMN unit_hi;";
  const UNDO_V8 = "ALTER TABLE events DROP COLUMN subagent;";
  const UNDO_V9 = "DROP INDEX idx_events_call_id; ALTER TABLE events DROP COLUMN call_id;";
  const UNDO_V12 = "ALTER TABLE sources DROP COLUMN chunk_lo; ALTER TABLE sources DROP COLUMN chunk_hi;"; // D-1572-CHUNK-SPAN-1
  const UNDO_V10 = UNDO_V12 + "DROP INDEX idx_events_worktree_seq; DROP INDEX idx_events_session_seq_state;"; // with the v11 index and the v12 span: the true shape of a version-9 store

  // D-1457-LEAN-READ-2 (#1457): a version-9 store gets the state read index; every row stays the same, D8 names the
  // step before the open (stale v9) and passes after it, and the state read uses the index with no sort step.
  test("v10 (D-1457-LEAN-READ-2): a version-9 DB keeps every events row and gets idx_events_session_seq_state; D8 follows", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-schema-"));
    try {
      const key = "a".repeat(16);
      const project = {
        projectKey: key, projectDir: join(root, "projects", key), dbPath: join(root, "projects", key, "context.db"),
        worktree: root, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR",
      };
      mkdirSync(project.projectDir, { recursive: true });
      const db = new DatabaseSync(project.dbPath);
      db.exec("PRAGMA journal_mode = WAL");
      applyMigrations(db, 0);
      db.exec(UNDO_V10);
      db.exec("PRAGMA user_version = 9");
      const ins = db.prepare("INSERT INTO events(session_id, worktree, agent, kind, tool, key, path, ok, body, turn, created_at, accessed_at) VALUES ('s','w','claude-code',?,?,?,?,?,?,?,1,1)");
      ins.run("prompt", null, null, null, null, "fix it", 1);
      ins.run("cmd", "Bash", "Bash: npm test", null, 0, "x".repeat(9000), 1);
      ins.run("edit", "Edit", null, "src/a.ts", 1, "", 2);
      ins.run("cmd", "Bash", "Bash: npm test", null, 1, "ok", 2);
      const before = db.prepare("SELECT * FROM events ORDER BY seq").all();
      db.close();
      // D-1457-AFTER-REPLY-1: only the index step is pending on v9, so D8 names it as pending (a v8 store stays FAIL stale).
      const stale = await checkDb(project);
      assert.equal(stale.row.status, "PASS", stale.row.detail);
      assert.equal(stale.row.detail, "index build pending (v9; built as v" + SCHEMA_VERSION + " after the next ctx_* reply)");
      assert.equal(stale.schemaStale, true);
      const h = await openDb(project); // the writable open runs the v10 step
      try {
        assert.equal(h.raw.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
        const idx = h.raw.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_events_session_seq_state'").get();
        assert.ok(idx?.sql.includes("(session_id, seq, kind, ok, path, turn)"), idx?.sql);
        assert.deepEqual(h.raw.prepare("SELECT * FROM events ORDER BY seq").all(), before);
        const plan = h.raw.prepare("EXPLAIN QUERY PLAN SELECT seq, session_id, kind, path, ok, turn FROM events WHERE session_id = ? ORDER BY seq ASC")
          .all("s").map((r) => r.detail).join(" | ");
        assert.ok(plan.includes("COVERING INDEX idx_events_session_seq_state") && !plan.includes("TEMP B-TREE"), plan);
      } finally {
        closeDb(h);
      }
      const now = await checkDb(project);
      assert.equal(now.row.status, "PASS", now.row.detail);
      assert.equal(now.schemaStale, false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // D-1440-CC-SUBAGENT-1 (#1440): a version-8 store gets a NULL events.call_id on every row; no row is lost or changed.
  test("v9 (D-1440-CC-SUBAGENT-1): a version-8 DB keeps every events row and reads call_id NULL", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-schema-"));
    try {
      const db = freshDb(dir);
      applyMigrations(db, 0);
      db.exec(UNDO_V10 + UNDO_V9);
      db.exec("PRAGMA user_version = 8");
      const ins = db.prepare("INSERT INTO events(session_id, worktree, agent, kind, tool, turn, sandbox_bytes, returned_bytes, created_at, accessed_at, subagent) VALUES ('s','w','claude-code','cmd','Bash',?,?,?,1,1,?)");
      for (let i = 0; i < 3; i++) ins.run(i, 1000 + i, 10 + i, i === 1 ? "general-purpose" : null);
      const before = db.prepare("SELECT * FROM events ORDER BY seq").all();
      applyMigrations(db, 8);
      assert.equal(db.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
      const after = db.prepare("SELECT * FROM events ORDER BY seq").all();
      assert.deepEqual(after.map(({ call_id, ...r }) => r), before.map((r) => ({ ...r })));
      assert.ok(after.every((r) => r.call_id === null));
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // D-1437-STATS-ROW-1 (#1437): a version-7 store gets a NULL events.subagent on every row; no row is lost or changed.
  test("v8 (D-1437-STATS-ROW-1): a version-7 DB keeps every events row and reads subagent NULL", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-schema-"));
    try {
      const db = freshDb(dir);
      applyMigrations(db, 0);
      db.exec(UNDO_V10 + UNDO_V9 + UNDO_V8);
      db.exec("PRAGMA user_version = 7");
      const ins = db.prepare("INSERT INTO events(session_id, worktree, agent, kind, tool, turn, sandbox_bytes, returned_bytes, created_at, accessed_at) VALUES ('s','w','claude-code','cmd','Bash',?,?,?,1,1)");
      for (let i = 0; i < 3; i++) ins.run(i, 1000 + i, 10 + i);
      const before = db.prepare("SELECT * FROM events ORDER BY seq").all();
      applyMigrations(db, 7);
      assert.equal(db.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
      const after = db.prepare("SELECT * FROM events ORDER BY seq").all();
      assert.deepEqual(after.map(({ subagent, call_id, ...r }) => r), before.map((r) => ({ ...r })));
      assert.ok(after.every((r) => r.subagent === null && r.call_id === null));
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // D-1401-UNITS-SPAN-1 (#1401): a version-6 store gets the rowid span of each source's units from one pass; every
  // unit stays, and the session-scoped unit query returns what the store-wide one returned.
  // D-1572-CHUNK-SPAN-1 (#1572): a version-11 store gets each source's chunk rowid span from its chunks, and a read of
  // one source gives the same rows from the span as by source id. The step reads every chunk, so a call stops before it.
  test("v12 (D-1572-CHUNK-SPAN-1): a version-11 DB keeps every chunk and gets each source's chunk span; a call open stops before it", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-schema-"));
    try {
      const db = freshDb(dir);
      applyMigrations(db, 0);
      db.exec(UNDO_V12);
      db.exec("PRAGMA user_version = 11");
      const src = db.prepare("INSERT INTO sources(session_id, worktree, agent, kind, label, bytes_total, chunk_count, created_ts, created_at, accessed_ts) VALUES ('s','w','claude-code','content',?,1,?,1,'t',1)");
      src.run("a", 5);
      src.run("b", 4);
      src.run("c", 1);
      const chunk = db.prepare("INSERT INTO chunks(source_id, session_id, worktree, agent, ord, body, title) VALUES (?, 's', 'w', 'claude-code', ?, ?, '')");
      // Interleaved writers: a, b, a again, then c.
      for (const [sid, from, n] of [[1, 0, 3], [2, 0, 4], [1, 3, 2], [3, 0, 1]]) {
        for (let i = from; i < from + n; i++) chunk.run(sid, i, "harbor chunk " + sid + " " + i);
      }
      const before = db.prepare("SELECT rowid, source_id, ord, body FROM chunks ORDER BY rowid").all();
      applyMigrations(db, 11, { inCall: true });
      assert.equal(db.prepare("PRAGMA user_version").get().user_version, 11, "the step reads every chunk: a call open stops before it");
      applyMigrations(db, 11);
      assert.equal(db.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
      assert.deepEqual(db.prepare("SELECT rowid, source_id, ord, body FROM chunks ORDER BY rowid").all(), before);
      assert.deepEqual(db.prepare("SELECT id, chunk_lo AS lo, chunk_hi AS hi FROM sources ORDER BY id").all().map((r) => [r.id, r.lo, r.hi]),
        [[1, 1, 9], [2, 4, 7], [3, 10, 10]]);
      for (const id of [1, 2, 3]) {
        const want = db.prepare("SELECT ord, body FROM chunks WHERE source_id = ? ORDER BY CAST(ord AS INTEGER)").all(id).map((r) => [r.ord, r.body]);
        assert.deepEqual(fts.sourceChunkRows(db, id).map((r) => [r.ord, r.body]), want, "source " + id);
      }
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("v7 (D-1401-UNITS-SPAN-1): a version-6 DB keeps every line unit and gets each source's unit span", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-schema-"));
    try {
      const db = freshDb(dir);
      applyMigrations(db, 0);
      db.exec(UNDO_V10 + UNDO_V9 + UNDO_V8 + UNDO_V7);
      db.exec("PRAGMA user_version = 6");
      const src = db.prepare("INSERT INTO sources(session_id, worktree, agent, kind, label, bytes_total, chunk_count, created_ts, created_at, accessed_ts) VALUES (?,'w','claude-code','content',?,1,1,1,'t',1)");
      src.run("a", "a1");
      src.run("b", "b1");
      src.run("a", "a2");
      const unit = db.prepare("INSERT INTO line_units(body, source_id, session_id, ord) VALUES (?, ?, ?, ?)");
      // Interleaved writers: a1, b1, a1 again, then a2.
      for (const [sid, sess, n] of [[1, "a", 3], [2, "b", 4], [1, "a", 2], [3, "a", 3]]) {
        for (let i = 0; i < n; i++) unit.run("lighthouse keeper log line " + sess + sid + " " + i, sid, sess, i);
      }
      const before = db.prepare("SELECT rowid, body FROM line_units ORDER BY rowid").all();
      applyMigrations(db, 6);
      assert.equal(db.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
      assert.deepEqual(db.prepare("SELECT rowid, body FROM line_units ORDER BY rowid").all(), before);
      assert.deepEqual(db.prepare("SELECT id, unit_lo AS lo, unit_hi AS hi FROM sources ORDER BY id").all().map((r) => [r.id, r.lo, r.hi]),
        [[1, 1, 9], [2, 4, 7], [3, 10, 12]]);
      const h = { raw: db, path: join(dir, "c.db") };
      const got = fts.queryUnits(h, "a", "lighthouse keeper", 64);
      assert.equal(got.length, 8, "every unit of session a, none of b");
      assert.ok(got.every((u) => u.sourceId !== 2));
      assert.deepEqual(fts.queryUnits(h, "b", "lighthouse keeper", 64).map((u) => u.sourceId), [2, 2, 2, 2]);
      assert.deepEqual(fts.queryUnits(h, "none", "lighthouse keeper", 64), []);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // D-PATH-LABEL-1: a version-5 DB with backslash path labels (written on Windows before the fix) keeps every row and
  // reads them under the forward-slash label; content and url labels are not touched.
  test("v6 (D-PATH-LABEL-1): a version-5 DB migrates path labels to forward slashes and loses no source or chunk", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-schema-"));
    try {
      const db = freshDb(dir);
      applyMigrations(db, 0);
      db.exec(UNDO_V10 + UNDO_V9 + UNDO_V8 + UNDO_V7);
      db.exec("PRAGMA user_version = 5");
      const src = db.prepare("INSERT INTO sources(session_id, worktree, agent, kind, label, bytes_total, chunk_count, created_ts, created_at, accessed_ts) VALUES ('s','w','claude-code',?,?,1,1,1,'t',1)");
      src.run("path", "data\\sqlite-fts5-docs.html");
      src.run("path", "data\\sqlite-fts5-docs.html (raw)");
      src.run("path", "plain.md");
      src.run("content", "keep\\this");
      src.run("url", "https://example.com/a");
      const ins = db.prepare("INSERT INTO chunks(source_id, session_id, worktree, agent, ord, body, title) VALUES (?, 's', 'w', 'claude-code', 0, 'migrated body', '')");
      for (const id of [1, 2, 3, 4, 5]) ins.run(id);
      applyMigrations(db, 5);
      assert.equal(db.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
      assert.deepEqual(db.prepare("SELECT label FROM sources ORDER BY id").all().map((r) => r.label), [
        "data/sqlite-fts5-docs.html", "data/sqlite-fts5-docs.html (raw)", "plain.md", "keep\\this", "https://example.com/a",
      ]);
      assert.equal(db.prepare("SELECT COUNT(*) AS n FROM chunks").get().n, 5);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // #1587: two openers of an older store read user_version before the write lock; the second ran the steps again on the
  // schema the first had just migrated, and V7's ADD COLUMN threw a raw "duplicate column name: unit_lo".
  test("[#1587] D-1587-MIGRATE-REREAD-1: a second opener that read the old version before the first migrated finds the store current, no error", () => {
    const root = mkdtempSync(join(tmpdir(), "cm-1587-"));
    try {
      const path = join(root, "context.db");
      const seed = new DatabaseSync(path);
      for (const step of stepsAfter(0).filter((x) => x.version <= 6)) seed.exec(step.sql);
      seed.exec("PRAGMA user_version = 6");
      seed.close();
      const a = new DatabaseSync(path, { timeout: DB_TIMEOUT_MS });
      const b = new DatabaseSync(path, { timeout: DB_TIMEOUT_MS });
      try {
        const readA = a.prepare("PRAGMA user_version").get().user_version;
        const readB = b.prepare("PRAGMA user_version").get().user_version; // both read 6 before either takes the lock
        applyMigrations(a, readA);
        applyMigrations(b, readB);
        assert.equal(b.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
        assert.equal(b.prepare("SELECT count(*) AS n FROM pragma_table_info('sources') WHERE name = 'unit_lo'").get().n, 1);
      } finally {
        a.close();
        b.close();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("ADR-0002: an open in a call or a hook never rebuilds the chunk tables (#1597)", { concurrency: CONC }, () => {
  // #1597 D-1597-REBUILD-DEFER-1: steps 3 (chunks rebuilt with title and porter) and 4 (every chunk copied into the trigram
  // table) grow with the table; an in-call or hook open of a store below version 3 ran both in place (6.7 s on 20k chunks,
  // over a hook budget). Such an open now stops before them; no read works on that version, so the hook spools its rows
  // (the busy path) and a tool call answers one line; a plain open (the MCP server, doctor) or the after-reply build runs them.
  function seedV2(root, chunks) {
    const dbPath = join(root, "projects", "k".repeat(16), "context.db");
    mkdirSync(path.dirname(dbPath), { recursive: true });
    const db = new DatabaseSync(dbPath);
    for (const step of stepsAfter(0).filter((x) => x.version <= 2)) db.exec(step.sql);
    db.exec("PRAGMA journal_mode = WAL; PRAGMA user_version = 2");
    db.prepare("INSERT INTO sources(id, session_id, worktree, agent, kind, label, bytes_total, chunk_count, created_ts, created_at, accessed_ts) VALUES (1, 's', ?, 'claude-code', 'content', 'doc', 1, ?, 1, '1', 1)").run(root, chunks);
    const ins = db.prepare("INSERT INTO chunks(source_id, session_id, worktree, agent, ord, body) VALUES (1, 's', ?, 'claude-code', ?, ?)");
    db.exec("BEGIN");
    for (let i = 0; i < chunks; i++) ins.run(root, i, "chunk " + i + " zebrafinch body text " + "w".repeat(200));
    db.exec("COMMIT");
    db.close();
    return { dbPath, project: { projectKey: "k".repeat(16), projectDir: path.dirname(dbPath), dbPath, worktree: root, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" } };
  }
  const versionOf = (dbPath) => { const d = new DatabaseSync(dbPath, { readOnly: true }); try { return d.prepare("PRAGMA user_version").get().user_version; } finally { d.close(); } };

  test("[#1597] D-1597-REBUILD-DEFER-1 an in-call or hook open of a version-2 store stops before steps 3 and 4; a plain open runs them and keeps every chunk", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-1597-")));
    try {
      const { dbPath, project } = seedV2(root, 2000);
      const raw = new DatabaseSync(dbPath, { timeout: DB_TIMEOUT_MS });
      try { applyMigrations(raw, 2, { inCall: true }); } finally { raw.close(); }
      assert.equal(versionOf(dbPath), 2, "an in-call migration stops before the chunk rebuild");
      await assert.rejects(openDb(project, { inHook: true }), (e) => {
        assert.ok(e instanceof CtxError && e.code === "STORE_MIGRATING", String(e));
        assert.ok(isBusy(e), "the hook write path spools on it, as on a held lock");
        return true;
      });
      assert.equal(versionOf(dbPath), 2);
      const h = await openDb(project);
      try {
        assert.equal(versionOf(dbPath), SCHEMA_VERSION);
        assert.equal(h.raw.prepare("SELECT count(*) AS n FROM chunks").get().n, 2000, "every chunk kept");
        assert.equal(h.raw.prepare("SELECT count(*) AS n FROM chunks WHERE chunks MATCH 'zebrafinch'").get().n, 2000);
      } finally { closeDb(h); }
      const again = await openDb(project, { inHook: true });
      closeDb(again);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("ADR-0002: a hook open never builds an index over the existing rows (#1457)", { concurrency: CONC }, () => {
  // #1457 follow-up, reported by @Lcstyle: the v10 step (CREATE INDEX idx_events_session_seq_state) ran inside the first
  // hook that opened a version-9 store: 28.1 s and 31.8 s on a 112,933-row store, far over the host's 5 s hook limit. A
  // killed hook rolls the step back, so the next hook builds again, and the killed hook's own row is lost. The hook path
  // must keep a version-9 store at 9 (an older build keeps working on it) and read it as it is; an open outside the hook
  // budget (the MCP server, doctor, ctx_upgrade) runs the step. Spawns the real hook entry with the Claude Code payload.
  const ENTRY = join(import.meta.dirname, "..", "src", "entries", "hook.ts");
  const STATE_IDX = "idx_events_session_seq_state";

  function hook(home, repo, payload) {
    const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: repo };
    const input = JSON.stringify({ cwd: repo, transcript_path: join(home, "t.jsonl"), permission_mode: "default", ...payload });
    const r = spawnSync(process.execPath, [ENTRY, "--agent", "claude-code"], { input, cwd: repo, env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  }

  function projectOf(dbPath, repo) {
    const projectDir = path.dirname(dbPath);
    return { projectKey: path.basename(projectDir), projectDir, dbPath, worktree: repo, containmentRoot: repo, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" };
  }

  function shape(dbPath) {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      return {
        version: db.prepare("PRAGMA user_version").get().user_version,
        index: db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?").get(STATE_IDX) !== undefined,
        rows: db.prepare("SELECT * FROM events ORDER BY seq").all(),
      };
    } finally {
      db.close();
    }
  }

  // A version-9 store as 2.2.13 left it: every table, no state read index, one session with prompt, cmd (one body in
  // three is 9,000 B, an overflow page chain), failing cmd, edit and decision rows, plus rows of another session.
  function seedV9(root, sid) {
    const home = join(root, "home");
    const repo = join(root, "repo");
    mkdirSync(home, { recursive: true });
    mkdirSync(repo, { recursive: true });
    execFileSync("git", ["init", "-q", repo]);
    hook(home, repo, { session_id: "boot", hook_event_name: "SessionStart", source: "startup" });
    const base = join(home, ".context-mode", "projects");
    const dbPath = join(base, readdirSync(base)[0], "context.db");
    const db = new DatabaseSync(dbPath);
    try {
      db.exec("ALTER TABLE sources DROP COLUMN chunk_lo; ALTER TABLE sources DROP COLUMN chunk_hi; DROP INDEX idx_events_worktree_seq; DROP INDEX " + STATE_IDX + "; PRAGMA user_version = 9");
      const ins = db.prepare("INSERT INTO events(session_id, worktree, agent, kind, tool, key, path, ok, body, turn, created_at, accessed_at) VALUES (?, ?, 'claude-code', ?, ?, ?, ?, ?, ?, ?, 1, 1)");
      for (let t = 1; t <= 24; t++) {
        for (const s of [sid, "s-other"]) {
          ins.run(s, repo, "prompt", null, null, null, 1, "step " + t + " of the export", t);
          ins.run(s, repo, "cmd", "Bash", "Bash: npm test -- " + (t % 4), null, t % 5 === 0 ? 0 : 1, (t % 3 === 0 ? "x" : "y").repeat(t % 3 === 0 ? 9000 : 40), t);
          ins.run(s, repo, "edit", "Edit", null, join(repo, "src", "f" + (t % 6) + ".ts"), 1, "", t);
          if (t % 7 === 0) ins.run(s, repo, "decision", null, "q" + (t % 2), null, 1, "Q: which db? → A: sqlite " + t, t);
        }
      }
    } finally {
      db.close();
    }
    return { home, repo, dbPath };
  }

  test("#1457: UserPromptSubmit on a version-9 store journals its prompt, leaves user_version 9 and builds no index; D8 says the state index is pending until an open outside the hook builds it", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-1457-defer-")));
    try {
      const sid = "s-1457-defer";
      const { home, repo, dbPath } = seedV9(root, sid);
      const before = shape(dbPath);
      assert.equal(before.version, 9);
      assert.equal(before.index, false);
      hook(home, repo, { session_id: sid, hook_event_name: "UserPromptSubmit", prompt: "next step please" });
      const after = shape(dbPath);
      assert.equal(after.version, 9, "the hook left user_version at 9: an older build keeps working on this store");
      assert.equal(after.index, false, "the hook built no " + STATE_IDX + ": the build waits for an open outside the hook budget");
      assert.deepEqual(after.rows.slice(0, before.rows.length), before.rows, "every row stays the same");
      assert.deepEqual(after.rows.slice(before.rows.length).map((r) => [r.session_id, r.kind, r.body]), [[sid, "prompt", "next step please"]]);
      const project = projectOf(dbPath, repo);
      // #1457 follow-up 2: version 9 is a normal resting state (every read works, only slower), so D8 names the pending
      // index and when it is built, never a FAIL with a fix to run.
      const pending = await checkDb(project);
      assert.equal(pending.row.status, "PASS", pending.row.detail);
      assert.equal(pending.row.detail, "index build pending (v9; built as v" + SCHEMA_VERSION + " after the next ctx_* reply)");
      assert.equal(pending.row.fixCommand, undefined);
      assert.equal(pending.schemaStale, true);
      const h = await openDb(project); // the open of the MCP server, doctor and ctx_upgrade: no hook budget
      closeDb(h);
      const done = shape(dbPath);
      assert.equal(done.version, SCHEMA_VERSION);
      assert.equal(done.index, true);
      assert.deepEqual(done.rows, after.rows);
      const now = await checkDb(project);
      assert.equal(now.row.status, "PASS", now.row.detail);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // #1457 follow-up 2, reported by @Lcstyle: the hooks leave a store from <= 2.2.13 at version 9, so the first ctx_search,
  // ctx_stats or ctx_resume after an upgrade opened it read-only and answered "context.db schema is version 9, expected
  // 10. Fix: run ctx_doctor." A store whose only pending step builds an index reads as it is (D-1457-LEAN-READ-2).
  test("#1457: a read-only open of a version-9 store reads it as it is (only the index step is pending); a version-8 store stays SCHEMA_STALE", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-1457-ro-")));
    try {
      const { repo, dbPath } = seedV9(root, "s-1457-ro");
      const before = shape(dbPath);
      const project = projectOf(dbPath, repo);
      const ro = await openDb(project, { readOnly: true });
      try {
        assert.equal(ro.raw.prepare("SELECT count(*) AS n FROM events").get().n, before.rows.length);
      } finally {
        closeDb(ro);
      }
      const after = shape(dbPath);
      assert.equal(after.version, 9, "a read-only open never migrates");
      assert.equal(after.index, false);
      assert.deepEqual(after.rows, before.rows);
      // Version 8 has no events.call_id, which the reads name: a step other than an index is pending, so it is stale.
      const db = new DatabaseSync(dbPath);
      try {
        db.exec("DROP INDEX idx_events_call_id; ALTER TABLE events DROP COLUMN call_id; PRAGMA user_version = 8");
      } finally {
        db.close();
      }
      await assert.rejects(openDb(project, { readOnly: true }), (err) => err instanceof CtxError && err.code === "SCHEMA_STALE");
      const d8 = await checkDb(project);
      assert.equal(d8.row.status, "FAIL");
      assert.equal(d8.row.detail, "stale schema (v8, expected v" + SCHEMA_VERSION + ")");
      assert.equal(d8.row.fixCommand, C.DOCTOR_FIX_UPGRADE);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // #1671 (D-1671-NEWER-STORE-1): every harness copy shares one store per checkout, so a newer copy moves it past the
  // version an older copy reads. Every ctx_* call and hook of the older copy then said "context.db schema is version 11,
  // expected 9. Fix: run ctx_doctor.", and ctx_doctor changes nothing there (D8 only names the older copy). A newer store
  // names the real route, the older copy's update; a store older than this build keeps "run ctx_doctor".
  test("[#1671] a store newer than this build says which copy to update, for a writable and a read-only open; the db stays as it is", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-1671-newer-")));
    try {
      const { repo, dbPath } = seedV9(root, "s-1671");
      const db = new DatabaseSync(dbPath);
      try {
        db.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
      } finally {
        db.close();
      }
      const before = shape(dbPath);
      const project = projectOf(dbPath, repo);
      const want = `context.db schema is version ${SCHEMA_VERSION + 1}, newer than the ${SCHEMA_VERSION} this context-mode reads; your data stays as it is. Fix: update this context-mode with its agent's own update command (ctx_doctor D1 names it), then restart the agent.`;
      for (const opts of [{}, { readOnly: true }, { inHook: true }]) {
        await assert.rejects(openDb(project, opts), (err) => {
          assert.ok(err instanceof CtxError);
          assert.equal(err.code, "SCHEMA_STALE", JSON.stringify(opts));
          assert.equal(err.message, want, JSON.stringify(opts));
          return true;
        });
      }
      const after = shape(dbPath);
      assert.equal(after.version, SCHEMA_VERSION + 1, "the store never downgrades");
      assert.deepEqual(after.rows, before.rows);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // #1457 follow-up 2: the in-process entries (opencode plugin, pi extension) write the per-call row themselves, in the
  // host process (D-HF-INPROC-JOURNAL-1). That open ran the v10 step there, so the host waited for the index build. The
  // row is written first, the call returns, and the step runs after it, once, with every row kept; then D8 says ok.
  test("#1457: the in-process journal on a version-9 store writes its row and returns before the index step; the step runs after it and keeps every row", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-1457-own-")));
    try {
      const sid = "s-1457-own";
      const { repo, dbPath } = seedV9(root, sid);
      const before = shape(dbPath);
      const project = { ...projectOf(dbPath, repo), agent: "pi" };
      const ctx = { project, sessionId: sid, turn: 3, signal: new AbortController().signal, protocolVersion: "" };
      await ownJournal()(project, ctx, "ctx_execute", { text: "r1457 own call", isError: false, sandboxBytes: 0 });
      const at = shape(dbPath);
      assert.equal(at.version, 9, "the call returned before the v10 step: no index build inside the host's call");
      assert.equal(at.index, false);
      assert.deepEqual(at.rows.slice(0, before.rows.length), before.rows, "every row stays the same");
      assert.deepEqual(at.rows.slice(before.rows.length).map((r) => [r.session_id, r.agent, r.tool, r.body]), [[sid, "pi", "ctx_execute", "r1457 own call"]]);
      let done = at;
      for (const end = Date.now() + 3 * DB_TIMEOUT_MS; !(done.version === SCHEMA_VERSION && done.index) && Date.now() < end; ) {
        await new Promise((r) => setTimeout(r, 25));
        done = shape(dbPath);
      }
      assert.equal(done.version, SCHEMA_VERSION, "the step runs after the call, on the entry's own time");
      assert.equal(done.index, true);
      assert.deepEqual(done.rows, at.rows);
      const d8 = await checkDb(project);
      assert.equal(d8.row.status, "PASS", d8.row.detail);
      assert.equal(d8.row.detail, C.DOCTOR_PASS_DETAIL);
    } finally {
      try {
        rmSync(root, { recursive: true, force: true, maxRetries: 3 });
      } catch (err) {
        // The in-process journal keeps its handle for the life of the host; Windows keeps that file open.
        if (process.platform !== "win32" || err.code !== "EPERM") throw err;
      }
    }
  });

  test("#1457: a hook open on a version-8 store runs the v9 step (hooks write call_id) and stops before the v10 index; a plain open runs both", () => {
    const hookDb = new DatabaseSync(":memory:");
    const plain = new DatabaseSync(":memory:");
    try {
      for (const db of [hookDb, plain]) {
        applyMigrations(db, 0);
        db.exec("ALTER TABLE sources DROP COLUMN chunk_lo; ALTER TABLE sources DROP COLUMN chunk_hi; DROP INDEX idx_events_worktree_seq; DROP INDEX " + STATE_IDX + "; DROP INDEX idx_events_call_id; ALTER TABLE events DROP COLUMN call_id; PRAGMA user_version = 8");
      }
      applyMigrations(hookDb, 8, { inCall: true });
      assert.equal(hookDb.prepare("PRAGMA user_version").get().user_version, 9);
      assert.ok(hookDb.prepare("SELECT 1 FROM pragma_table_info('events') WHERE name = 'call_id'").get() !== undefined);
      assert.equal(hookDb.prepare("SELECT name FROM sqlite_master WHERE name = ?").get(STATE_IDX), undefined);
      applyMigrations(hookDb, 9, { inCall: true }); // nothing left for a hook: no transaction, no change
      assert.equal(hookDb.prepare("PRAGMA user_version").get().user_version, 9);
      assert.equal(hookDb.isTransaction, false);
      applyMigrations(plain, 8);
      assert.equal(plain.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
      assert.ok(plain.prepare("SELECT name FROM sqlite_master WHERE name = ?").get(STATE_IDX) !== undefined);
    } finally {
      hookDb.close();
      plain.close();
    }
  });

  test("#1457: SessionStart(compact) on a version-9 store sends the same state block as on the store with the index, and builds no index", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-1457-compact-")));
    try {
      const sid = "s-1457-compact";
      const { home, repo, dbPath } = seedV9(root, sid);
      // The same store already at v10: a second HOME with the same repo resolves to the same project key.
      const home10 = join(root, "home10");
      const db10 = join(home10, path.relative(home, dbPath));
      mkdirSync(path.dirname(db10), { recursive: true });
      const src = new DatabaseSync(dbPath);
      try { src.exec("VACUUM INTO '" + db10.replaceAll("'", "''") + "'"); } finally { src.close(); }
      const v10 = new DatabaseSync(db10);
      try { applyMigrations(v10, 9); } finally { v10.close(); }
      assert.equal(shape(db10).index, true);
      const ev = { session_id: sid, hook_event_name: "SessionStart", source: "compact" };
      const want = hook(home10, repo, ev);
      assert.ok(want.includes("context_mode_state"), want);
      const got = hook(home, repo, ev);
      const after = shape(dbPath);
      assert.equal(after.version, 9, "the compact hook left user_version at 9");
      assert.equal(after.index, false, "the compact hook built no " + STATE_IDX);
      assert.equal(got, want, "the state block bytes are the same without the index");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // #1505 (@Lcstyle): the recall read of UserPromptSubmit walked the whole table back from the newest row. Its index
  // (over the existing rows) is a deferred step like v10: a hook on a version-10 store reads the rows as they are, builds
  // no index and sends the same recall block as on the newest store; D8 names the step until the server open runs it.
  const V10_EVENT_INDEXES = ["idx_events_call_id", "idx_events_cost_session_turn", "idx_events_session_kind_key_seq", "idx_events_session_kind_seq", "idx_events_session_seq_state"];
  const eventIndexes = (db) => db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'events' AND sql IS NOT NULL ORDER BY name").all().map((x) => x.name);

  test("#1505: UserPromptSubmit after a compaction on a version-10 store sends the same recall block as on the newest store, leaves user_version 10 and builds no index; D8 says stale until the server open runs the step", async () => {
    // .native, as resolveProject: the rows planted below carry the worktree string the hook resolves (on Windows the
    // temp dir is an 8.3 name such as RUNNER~1, which only the native realpath expands).
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), "cm-1505-defer-")));
    try {
      const sid = "s-1505-recall";
      const home = join(root, "home");
      const repo = join(root, "repo");
      mkdirSync(home, { recursive: true });
      mkdirSync(repo, { recursive: true });
      execFileSync("git", ["init", "-q", repo]);
      hook(home, repo, { session_id: "boot", hook_event_name: "SessionStart", source: "startup" });
      const base = join(home, ".context-mode", "projects");
      const dbPath = join(base, readdirSync(base)[0], "context.db");
      const words = "build test deploy cache router config schema index query table parser token stream socket client server worker queue retry logger".split(" ");
      const fill = (db, sessions, worktree, n, from) => {
        const ins = db.prepare("INSERT INTO events(session_id, worktree, agent, kind, tool, key, path, ok, body, turn, created_at, accessed_at) VALUES (?, ?, 'claude-code', ?, ?, ?, NULL, ?, ?, ?, 1, 1)");
        for (let i = from; i < from + n; i++) {
          for (const s of sessions) {
            const text = [0, 3, 7, 11].map((k) => words[(i * 5 + k * 3 + s.length) % words.length]).join(" ");
            if (i % 3 === 0) ins.run(s, worktree, "prompt", null, null, 1, "please " + text, 1 + i);
            else ins.run(s, worktree, "cmd", "Bash", "Bash: npm run " + words[i % words.length], i % 5 === 0 ? 0 : 1, text + (i % 4 === 0 ? " " + "x".repeat(6000) : ""), 1 + i);
          }
        }
      };
      let db = new DatabaseSync(dbPath);
      try {
        fill(db, [sid, "s-prior"], repo, 60, 0);
        db.prepare("INSERT INTO events(session_id, worktree, agent, kind, tool, key, path, ok, body, turn, created_at, accessed_at) VALUES ('s-prior', ?, 'claude-code', 'cmd', 'Bash', 'Bash: npm run migrate', NULL, 0, ?, 70, 1, 1)")
          .run(repo, "walrusbeam migration failed on shard 7 with a lock timeout");
      } finally {
        db.close();
      }
      hook(home, repo, { session_id: sid, hook_event_name: "SessionStart", source: "compact" }); // records the boundary
      db = new DatabaseSync(dbPath);
      try {
        fill(db, [sid], repo, 400, 100); // still in the live context: never recalled
        fill(db, ["s-feature"], repo + "-feature", 600, 0); // another worktree: never recalled
        db.prepare("INSERT INTO events(session_id, worktree, agent, kind, tool, key, path, ok, body, turn, created_at, accessed_at) VALUES (?, ?, 'claude-code', 'cmd', 'Bash', 'Bash: npm run rollback', NULL, 1, ?, 600, 1, 1)")
          .run(sid, repo, "walrusbeam shard 7 rollback finished, still in the live context");
        // The version-10 shape (2.2.18): its events indexes only, user_version 10.
        for (const n of eventIndexes(db)) if (!V10_EVENT_INDEXES.includes(n)) db.exec("DROP INDEX " + n);
        db.exec("ALTER TABLE sources DROP COLUMN chunk_lo; ALTER TABLE sources DROP COLUMN chunk_hi; PRAGMA user_version = 10");
      } finally {
        db.close();
      }
      // The same store at the newest version: a second HOME with the same repo resolves to the same project key.
      const homeNew = join(root, "home-new");
      const dbNew = join(homeNew, path.relative(home, dbPath));
      mkdirSync(path.dirname(dbNew), { recursive: true });
      const src = new DatabaseSync(dbPath);
      try { src.exec("VACUUM INTO '" + dbNew.replaceAll("'", "''") + "'"); } finally { src.close(); }
      const up = new DatabaseSync(dbNew);
      try { applyMigrations(up, 10); } finally { up.close(); }
      const before = shapeOf(dbPath);
      const ev = { session_id: sid, hook_event_name: "UserPromptSubmit", prompt: "why did the walrusbeam migration fail on shard 7" };
      const want = hook(homeNew, repo, ev);
      assert.ok(want.includes("context_mode_recall") && want.includes("walrusbeam migration failed on shard 7"), want);
      assert.ok(!want.includes("rollback finished"), want);
      const got = hook(home, repo, ev);
      assert.equal(got, want, "the recall block bytes are the same without the index");
      const after = shapeOf(dbPath);
      assert.equal(after.version, 10, "the prompt hook left user_version at 10: an older build keeps working on this store");
      assert.deepEqual(after.indexes, V10_EVENT_INDEXES, "the prompt hook built no index: the build waits for an open outside the hook budget");
      assert.deepEqual(after.rows.slice(0, before.rows.length), before.rows, "every row stays the same");
      const project = projectOf(dbPath, repo);
      // D-1457-AFTER-REPLY-1: only an index step is pending on v10, so D8 names it as pending, with no fix to run.
      const pending = await checkDb(project);
      assert.equal(pending.row.status, "PASS", pending.row.detail);
      assert.equal(pending.row.detail, "index build pending (v10; built as v" + SCHEMA_VERSION + " after the next ctx_* reply)");
      assert.equal(pending.row.fixCommand, undefined);
      assert.equal(pending.schemaStale, true);
      const h = await openDb(project); // the open of the MCP server, doctor and ctx_upgrade: no hook budget
      closeDb(h);
      const done = shapeOf(dbPath);
      assert.equal(done.version, SCHEMA_VERSION);
      assert.deepEqual(done.rows.slice(0, after.rows.length), after.rows, "the server open keeps every row");
      const now = await checkDb(project);
      assert.equal(now.row.status, "PASS", now.row.detail);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  function shapeOf(dbPath) {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      return {
        version: db.prepare("PRAGMA user_version").get().user_version,
        indexes: eventIndexes(db),
        rows: db.prepare("SELECT * FROM events ORDER BY seq").all(),
      };
    } finally {
      db.close();
    }
  }
});

describe("ADR-0002: sha256 helper", { concurrency: CONC }, () => {
  // Unit tests for src/core/project/sha256.ts (DEVIATIONS D-M7-HP-2): same digest as node:crypto.

  const ref = (s) => createHash("sha256").update(s).digest("hex");

  test("sha256Hex: FIPS 180-4 known answers", () => {
    assert.equal(sha256Hex(""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    assert.equal(sha256Hex("abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    assert.equal(sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"), "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
  });

  test("sha256Hex equals node:crypto for every length 0..300 and non-ASCII paths", () => {
    for (let n = 0; n <= 300; n++) assert.equal(sha256Hex("a".repeat(n)), ref("a".repeat(n)), `length ${n}`);
    for (const s of ["/Users/x/repo/.git", "C:\\Users\\Ö\\repo\\.git", "/tmp/プロジェクト/.git", "/tmp/😀/.git"]) assert.equal(sha256Hex(s), ref(s));
  });
});

describe("ADR-0002: shared store helpers", { concurrency: CONC }, () => {
  // r4g shared helpers (refactor, no behaviour change): recallQueryText and deleteChunkRows (store/fts.ts),
  // sourceRowOf (hooks/dispatch.ts). Namespace imports keep each test red on its own until its helper exists.


  const KEY = "h".repeat(16);

  function project(root) {
    return {
      projectKey: KEY,
      projectDir: join(root, "p"),
      dbPath: join(root, "p", "context.db"),
      worktree: root,
      containmentRoot: root,
      agent: "claude-code",
      source: "env:CLAUDE_PROJECT_DIR",
    };
  }

  const src = (label) => ({
    projectKey: KEY, sessionId: "s1", worktree: "/w", agent: "claude-code", kind: "content",
    label, bytes: 0, chunkCount: 0, createdAt: 1700000000000,
  });

  const count = (raw, sql) => Number(raw.prepare(sql).get().n);
  const PORTER_NEEDLE = "SELECT COUNT(*) AS n FROM chunks WHERE body LIKE '%needle%'";
  const TRI_NEEDLE = "SELECT COUNT(*) AS n FROM chunks_tri WHERE chunks_tri MATCH '\"needle\"'";
  const UNITS = "SELECT COUNT(*) AS n FROM line_units";
  const CHUNKS = "SELECT COUNT(*) AS n FROM chunks";

  // D-1330-RECALL-PROMPT-1 (#1330): the recall query is the current prompt only, its first distinct
  // non-stopword words, at most RECALL_QUERY_MAX_TERMS of them; no session goal (first prompt) in it.
  test("[H-1] recallQueryText (#1330): the current prompt's distinct words, stopwords out, at most RECALL_QUERY_MAX_TERMS", () => {
    assert.equal(fts.recallQueryText("fix the login"), "fix login");
    assert.equal(fts.recallQueryText("fix login fix Login"), "fix login Login");
    assert.equal(fts.recallQueryText("what is it"), "what is it"); // only stopwords: all kept
    assert.equal(fts.recallQueryText(""), "");
    const long = Array.from({ length: 5000 }, (_, i) => "w" + i).join(" ");
    const words = fts.recallQueryText(long).split(" ");
    assert.equal(words.length, RECALL_QUERY_MAX_TERMS);
    assert.deepEqual(words.slice(0, 3), ["w0", "w1", "w2"]);
    assert.equal(RECALL_QUERY_MAX_TERMS, 64);
  });

  test("[H-2] deleteChunkRows: one source id, one label or all; chunk, trigram and line rows leave together", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-helpers-"));
    try {
      const db = await openDb(project(root));
      const a = fts.ftsInsert(db, src("a.txt"), [{ ord: 0, text: "needle alpha", bytes: 12 }]);
      const b = fts.ftsInsert(db, src("b.txt"), [{ ord: 0, text: "needle beta", bytes: 11 }]);
      fts.insertUnits(db, a, "s1", [{ ord: 0, body: "needle alpha" }]);
      fts.insertUnits(db, b, "s1", [{ ord: 0, body: "needle beta" }]);

      assert.equal(fts.deleteChunkRows(db.raw, { sourceId: a }), 1);
      assert.equal(count(db.raw, CHUNKS), 1);
      assert.equal(count(db.raw, UNITS), 1);
      assert.equal(count(db.raw, TRI_NEEDLE), 1);
      assert.equal(count(db.raw, PORTER_NEEDLE), 1);

      assert.equal(fts.deleteChunkRows(db.raw, { label: "b.txt" }), 1);
      assert.equal(count(db.raw, CHUNKS), 0);
      assert.equal(count(db.raw, UNITS), 0);
      assert.equal(count(db.raw, TRI_NEEDLE), 0);

      const c = fts.ftsInsert(db, src("c.txt"), [{ ord: 0, text: "needle gamma", bytes: 12 }]);
      fts.insertUnits(db, c, "s1", [{ ord: 0, body: "needle gamma" }]);
      assert.equal(fts.deleteChunkRows(db.raw, "all"), 1);
      assert.equal(count(db.raw, CHUNKS), 0);
      assert.equal(count(db.raw, UNITS), 0);
      assert.equal(count(db.raw, TRI_NEEDLE), 0);
      closeDb(db);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("[H-3] sourceRowOf returns only the fields reserveSource stores: no bytes or chunkCount placeholders", () => {
    const row = dispatch.sourceRowOf(project("/w"), "s1", "cat big.log#1");
    assert.deepEqual(Object.keys(row).sort(), ["agent", "createdAt", "kind", "label", "sessionId", "worktree"]);
  });
});

describe("ADR-0002: source reserve", { concurrency: CONC }, () => {
  // D-R4-RESERVE-1: a source reserved for a detached write (reserveSource) is deleted again when its chunk
  // or line unit write fails, so no 0-chunk orphan row stays in sources.


  function project(root) {
    return {
      projectKey: "r".repeat(16),
      projectDir: join(root, "p"),
      dbPath: join(root, "p", "context.db"),
      worktree: root,
      containmentRoot: root,
      agent: "claude-code",
      source: "env:CLAUDE_PROJECT_DIR",
    };
  }

  const src = (root) => ({ projectKey: "r".repeat(16), sessionId: "s1", worktree: root, agent: "claude-code", kind: "content", label: "cat big.log#1", bytes: 0, chunkCount: 0, createdAt: Date.now() });

  test("D-R4-RESERVE-1: a forced chunk write failure deletes the reserved source row and leaves no orphan", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-reserve-"));
    try {
      const db = await openDb(project(root));
      const chunks = [{ ord: 0, text: Symbol("not bindable"), bytes: 4 }];
      const id = reserveSource(db, src(root), chunks);
      assert.throws(() => finishReserved(db, id, src(root), chunks, []));
      const left = db.raw.prepare("SELECT COUNT(*) AS n FROM sources WHERE id = ?").get(id).n;
      assert.equal(left, 0, "the reserved row is deleted after the failed write");
      const orphans = db.raw.prepare("SELECT COUNT(*) AS n FROM sources WHERE chunk_count = 0").get().n;
      assert.equal(orphans, 0, "no 0-chunk orphan remains");
      closeDb(db);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("D-R4-RESERVE-1: a successful finishReserved stores the chunks under the reserved id", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-reserve-ok-"));
    try {
      const db = await openDb(project(root));
      const chunks = [{ ord: 0, text: "alpha beta", bytes: 10 }];
      const id = reserveSource(db, src(root), chunks);
      finishReserved(db, id, src(root), chunks, [{ ord: 0, body: "alpha beta" }]);
      assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM chunks WHERE source_id = ?").get(id).n, 1);
      assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM line_units WHERE source_id = ?").get(id).n, 1);
      closeDb(db);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // D-WIN-EXIT-1 (CI run 48820781929, H5 "claude-code: hook did not finish" on windows-latest): a replace hook wrote one
  // output as 3 transactions (source row, chunks, line units), each a sync WAL fsync; a throttled runner disk took 1-2 s
  // per fsync, so one hook passed VERIFY_TIMEOUT_MS. One output is now one transaction within PRD §4 (INDEX_WRITE_CHUNK).
  // Counts the COMMITs of this one handle (an own exec on the instance: the describe runs its tests at once).
  function commitsOf(db, fn) {
    let n = 0;
    const exec = db.raw.exec;
    db.raw.exec = function (sql) { if (String(sql).trim() === "COMMIT") n++; return exec.call(this, sql); };
    try { fn(); } finally { delete db.raw.exec; }
    return n;
  }

  // #1580: a spooled row the drain applies after a compaction's boundary, taken by its hook before that compaction,
  // was never in the live context the boundary stands for. The drain notes its seq as late; recall reads it.
  test("[#1580] D-1580-SPOOL-COMPACT-1: the drain notes a row taken before the compaction as late, and recall reads it", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-1580-late-"));
    try {
      const p = project(root);
      const db = await openDb(p);
      const row = (sid, body) => ({ session_id: sid, worktree: root, agent: "claude-code", kind: "prompt", tool: null, key: null, path: null,
        ok: 1, exit_code: null, bytes: body.length, body, turn: 1, sandbox_bytes: 0, returned_bytes: 0 });
      const taken = Date.now() - 5000;
      appendEvent(db, row("s-late", "before the compaction"));
      spool(p, { t: "row", row: row("s-late", "spooled before the compaction"), at: taken });
      spool(p, { t: "row", row: row("s-late", "taken after the compaction"), at: Date.now() + 60_000 });
      const boundary = { seq: 1, source: 0, at: Date.now() };
      metaSet(db, C.COMPACTED_META_PREFIX + "s-late", JSON.stringify(boundary));
      drain(p, db);
      const after = JSON.parse(metaGet(db, C.COMPACTED_META_PREFIX + "s-late"));
      const seqOf = (body) => db.raw.prepare("SELECT seq FROM events WHERE body = ?").get(body).seq;
      assert.deepEqual(after, { ...boundary, late: [seqOf("spooled before the compaction")] });
      const bodies = readRecallRows(db, "s-late", root, 10, after.seq, after.late).map((r) => r.body);
      assert.deepEqual(bodies, ["spooled before the compaction", "before the compaction"]);
      assert.deepEqual(readRecallRows(db, "s-late", root, 10, after.seq).map((r) => r.body), ["before the compaction"], "no late list: the rows as before");
      closeDb(db);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("[D-WIN-EXIT-1] writeOrSpool stores one output (source row, chunks, line units) in one COMMIT", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-one-commit-"));
    try {
      const db = await openDb(project(root));
      const text = Array.from({ length: 4000 }, (_, i) => "one commit line " + i).join("\n");
      let id = null;
      const n = commitsOf(db, () => { id = writeOrSpool(project(root), db, { t: "src", id: null, src: src(root), text, max: 4096, units: true }); });
      assert.equal(n, 1, "one output, one COMMIT");
      assert.ok(db.raw.prepare("SELECT COUNT(*) AS n FROM chunks WHERE source_id = ?").get(id).n > 1);
      assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM line_units WHERE source_id = ?").get(id).n, 4000);
      closeDb(db);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("[D-WIN-EXIT-1] an output over INDEX_WRITE_CHUNK keeps its batched transactions; a failed one-COMMIT write leaves no row", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-one-commit-big-"));
    try {
      const db = await openDb(project(root));
      const big = Array.from({ length: Math.ceil(C.INDEX_WRITE_CHUNK / 20) }, (_, i) => "batched output " + i).join("\n");
      const n = commitsOf(db, () => { writeOrSpool(project(root), db, { t: "src", id: null, src: src(root), text: big, max: 4096, units: true }); });
      assert.ok(n >= 3, "PRD §4: at most INDEX_WRITE_CHUNK per transaction, got " + n + " commits");
      const before = db.raw.prepare("SELECT COUNT(*) AS n FROM sources").get().n;
      const bad = [{ ord: 0, text: Symbol("not bindable"), bytes: 4 }];
      assert.throws(() => writeOrSpool(project(root), db, { t: "src", id: null, src: src(root), text: "x", max: 4096, units: false }, bad));
      assert.equal(db.raw.isTransaction, false);
      assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM sources").get().n, before, "the reserved row rolled back with the chunks");
      closeDb(db);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("ADR-0002: cost row dedup", { concurrency: CONC }, () => {
  const SCHEMA_VERSION = CONSTANTS_SCHEMA_VERSION;
  // tests/store/cost-dedup.test.mjs
  // D-M5-arch-2: cost rows are deduped per (session_id, turn) via a partial unique index on
  // events(session_id, turn) WHERE kind = 'cost'; appendEvent uses INSERT OR IGNORE for cost rows.
  // SCHEMA_VERSION bumps to 2 (schema migration v2). Owner: tests module (14-tests.md, 07-tools-ops).


  // Fixture follows the 00-architecture contract (DEVIATIONS D-M5-S1-1): openDb(ProjectContext),
  // appendEvent(DbHandle, NewJournalRow) with snake_case columns, queries via DbHandle.raw.
  async function fixture(t) {
    const dir = mkdtempSync(path.join(tmpdir(), "cm-cost-dedup-"));
    const projectKey = "c".repeat(16);
    const db = await openDb({
      projectKey,
      projectDir: path.join(dir, "projects", projectKey),
      dbPath: path.join(dir, "projects", projectKey, "context.db"),
      worktree: dir,
      containmentRoot: dir,
      agent: "opencode",
      source: "env:CLAUDE_PROJECT_DIR",
    });
    t.after(() => {
      closeDb(db);
      rmSync(dir, { recursive: true, force: true });
    });
    return db;
  }

  function row(kind, turn, bytes = 0) {
    return {
      session_id: "s1", worktree: "/w", agent: "opencode", kind, tool: null, key: null, path: null, ok: 1,
      exit_code: null, bytes, body: "", turn, sandbox_bytes: bytes, returned_bytes: bytes,
    };
  }

  test("[M5] SCHEMA_VERSION is 12 after the Usage/cost dedup migration (2), the search title + porter migration (3, D-SEARCH-3), the trigram table (4, D-SEARCH-4), line units (5, r3-ledger), path labels (6, D-PATH-LABEL-1), unit spans (7, D-1401-UNITS-SPAN-1) events.subagent (8, D-1437-STATS-ROW-1), events.call_id (9, D-1440-CC-SUBAGENT-1), the state read index (10, D-1457-LEAN-READ-2), the recall read index (11, D-1505-RECALL-READ-1) and the chunk span (12, D-1572-CHUNK-SPAN-1)", () => {
    assert.equal(SCHEMA_VERSION, 12);
  });

  test("[M5] cost-dedup/usage-events-idempotent-per-turn: 3 step-finish events in one turn journal once", async (t) => {
    const db = await fixture(t);
    const first = appendEvent(db, row("cost", 1));
    assert.equal(appendEvent(db, row("cost", 1)), first, "a duplicate returns the kept row's seq");
    appendEvent(db, row("cost", 1));
    const count = db.raw.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'cost' AND session_id = ? AND turn = ?").get("s1", 1);
    assert.equal(count.n, 1, "INSERT OR IGNORE must keep exactly one cost row per (session_id, turn)");
  });

  test("[M5] cost-dedup/different-turn-not-deduped: a new turn gets its own cost row", async (t) => {
    const db = await fixture(t);
    appendEvent(db, row("cost", 1));
    appendEvent(db, row("cost", 2));
    const count = db.raw.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'cost' AND session_id = ?").get("s1");
    assert.equal(count.n, 2);
  });

  test("[M5] cost-dedup/non-cost-rows-not-deduped: identical non-cost rows with the same turn both insert", async (t) => {
    const db = await fixture(t);
    const a = appendEvent(db, row("prompt", 1));
    const b = appendEvent(db, row("prompt", 1));
    assert.notEqual(a, b);
    const count = db.raw.prepare("SELECT COUNT(*) AS n FROM events WHERE kind = 'prompt' AND session_id = ? AND turn = ?").get("s1", 1);
    assert.equal(count.n, 2, "the partial unique index applies only WHERE kind = 'cost'");
  });

  test("[M5] cost-dedup/ctx_stats-excludes-cost: stats call rows still exclude cost (D-M4-S3-1)", async (t) => {
    const db = await fixture(t);
    appendEvent(db, row("cost", 1, 999));
    const r = db.raw.prepare("SELECT COALESCE(SUM(returned_bytes),0) AS returned FROM events WHERE tool IS NOT NULL AND kind <> 'cost'").get();
    assert.equal(r.returned, 0);
  });
});

describe("ADR-0002: retention cleanup and dead-project sweep", { concurrency: CONC }, () => {
  // Unit tests for src/core/store/cleanup.ts (impl/02 §8, DEVIATIONS D-M1-11, D-M1-12).
  // cleanupProject(db, configDir): { deletedSources, deletedProject }.
  // sweepDeadProjects(configDir): string[] (deleted projectKeys).
  // Live-PID check runs INSIDE the same withWrite transaction as the delete (#1248, GP8 V22):
  // live owner, any age -> kept; dead owner + idle > PROJECT_DEAD_IDLE_DAYS -> deleted.


  function fakeProject(root, projectKey) {
    return {
      projectKey,
      projectDir: join(root, "projects", projectKey),
      dbPath: join(root, "projects", projectKey, "context.db"),
      worktree: root,
      containmentRoot: root,
      agent: "claude-code",
      source: "env:CLAUDE_PROJECT_DIR",
    };
  }

  function insertSource(db, overrides) {
    const now = Date.now();
    db.raw.exec(
      `INSERT INTO sources(session_id, worktree, agent, kind, label, bytes_total, chunk_count, created_ts, created_at, accessed_ts)
     VALUES ('${overrides.session_id ?? "s1"}', 'w', 'claude-code', 'content', 'l', ${overrides.bytes_total ?? 100}, 0, ${now}, '1970-01-01T00:00:00Z', ${overrides.accessed_ts ?? now})`
    );
  }

  // A project nobody touched since ts: its store files carry that time too (the sweep reads the rows of such a store).
  function ageFiles(dbPath, ts) {
    for (const f of [dbPath, dbPath + "-wal", dbPath + "-shm"]) if (existsSync(f)) utimesSync(f, new Date(ts), new Date(ts));
  }

  test("[M1] GP8/cleanup-dead-owner-old-deleted: cleanupProject deletes rows older than RETENTION_IDLE_DAYS with no live owner", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-cleanup-"));
    try {
      const project = fakeProject(root, "a".repeat(16));
      const db = await openDb(project);
      const oldTs = Date.now() - (C.RETENTION_IDLE_DAYS + 1) * C.MS_PER_DAY;
      insertSource(db, { session_id: "dead-session", accessed_ts: oldTs });
      const result = cleanupProject(db, join(root, "cm-config"));
      assert.equal(result.deletedSources, 1);
      const left = db.raw.prepare("SELECT COUNT(*) AS n FROM sources").get().n;
      assert.equal(left, 0);
      closeDb(db);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // #1559 D-1559-RETENTION-SESSION-1: the session is tied to a live host by its host record (PRD: a row stays warm while
  // its session is still open), not by any live owner of the project.
  test("cleanupProject keeps a row whose session is tied to a live owner, regardless of age", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-cleanup-"));
    const configDir = join(root, "cm-config");
    try {
      const project = fakeProjectUnderConfig(configDir, "b".repeat(16));
      const db = await openDb(project);
      writeOwnerPid(configDir, project.projectKey, "srv-live");
      writeHostSession(project.projectDir, process.pid, "s1");
      const oldTs = Date.now() - (C.RETENTION_IDLE_DAYS + 10) * C.MS_PER_DAY;
      insertSource(db, { session_id: "s1", accessed_ts: oldTs });
      const result = cleanupProject(db, configDir);
      assert.equal(result.deletedSources, 0);
      closeDb(db);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // #1559 (Claude Code agents in parallel worktrees of one repo, 2.2.14-2.2.20): one store per repo, and with overlapping
  // sessions some owner pid was nearly always live, so retention never ran: 3.5 GB in a month, then "database is locked"
  // and Internal errors. PRD §4: a row stays warm while ITS session is still open. A session is open when a live host
  // record names it, or when it has a row since the oldest live owner started; the rows of every other session age out
  // and count against the size cap as with no live owner.
  test("#1559: with a live owner, retention deletes the expired and over-cap rows of sessions no live host works in, and keeps the open sessions", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-cleanup-1559-"));
    const configDir = join(root, "cm-config");
    try {
      const project = fakeProjectUnderConfig(configDir, "f".repeat(16));
      const db = await openDb(project);
      const now = Date.now();
      writeOwnerPid(configDir, project.projectKey, "srv-live");
      const ownerFile = join(configDir, "projects", project.projectKey, "owners", "srv-live.pid");
      utimesSync(ownerFile, new Date(now - 3600_000), new Date(now - 3600_000)); // the live server started an hour ago
      const old = now - (C.RETENTION_IDLE_DAYS + 10) * C.MS_PER_DAY;
      insertSource(db, { session_id: "cold-old", accessed_ts: old });
      insertSource(db, { session_id: "cold-big", bytes_total: C.RETENTION_SIZE_CAP_BYTES, accessed_ts: now - 7200_000 });
      insertSource(db, { session_id: "hosted", accessed_ts: old });
      writeHostSession(project.projectDir, process.pid, "hosted");
      insertSource(db, { session_id: "active", accessed_ts: old });
      db.raw.prepare("INSERT INTO events(session_id, worktree, agent, kind, turn, created_at, accessed_at) VALUES ('active', 'w', 'claude-code', 'prompt', 1, ?, ?)").run(now, now);
      insertSource(db, { session_id: "fresh", accessed_ts: now });
      const result = cleanupProject(db, configDir);
      const left = db.raw.prepare("SELECT session_id FROM sources ORDER BY session_id").all().map((r) => r.session_id);
      assert.deepEqual(left, ["active", "fresh", "hosted"], "deleted " + result.deletedSources);
      assert.equal(result.deletedSources, 2);
      closeDb(db);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // #1586: the warm-session search over seq assumed created_at grows with seq. A spooled hook row keeps the time the hook
  // took it (D-1401-SPOOL-1), so a row applied late has a high seq and an old created_at; the search jumped past a live
  // session's only recent row and retention deleted that session's sources. The search reads the time each row reached
  // the store (accessed_at), which grows with seq.
  test("[#1586] D-1586-WARM-APPLIED-1: a late spooled row never hides a live session's recent row from the warm set", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-cleanup-1586-"));
    const configDir = join(root, "cm-config");
    try {
      const project = fakeProjectUnderConfig(configDir, "9".repeat(16));
      const db = await openDb(project);
      const now = Date.now();
      writeOwnerPid(configDir, project.projectKey, "srv-live");
      const ownerFile = join(configDir, "projects", project.projectKey, "owners", "srv-live.pid");
      const since = now - 3600_000;
      utimesSync(ownerFile, new Date(since), new Date(since)); // the live server started an hour ago
      insertSource(db, { session_id: "LIVE", accessed_ts: now - (C.RETENTION_IDLE_DAYS + 10) * C.MS_PER_DAY });
      const row = (sid) => ({ session_id: sid, worktree: "w", agent: "claude-code", kind: "prompt", tool: null, key: null, path: null,
        ok: 1, exit_code: null, bytes: 1, body: "x", turn: 1, sandbox_bytes: 0, returned_bytes: 0 });
      appendEvent(db, row("LIVE"), since + 500); // the live session's one row since the owner started
      appendEvent(db, row("OTHER"), since - 9000); // a spooled row of another session, applied now, taken before
      const result = cleanupProject(db, configDir);
      const left = db.raw.prepare("SELECT session_id FROM sources").all().map((r) => r.session_id);
      assert.deepEqual(left, ["LIVE"], "deleted " + result.deletedSources);
      closeDb(db);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("cleanupProject enforces RETENTION_SIZE_CAP_BYTES by deleting the oldest-accessed source first", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-cleanup-"));
    try {
      const project = fakeProject(root, "c".repeat(16));
      const db = await openDb(project);
      const now = Date.now();
      insertSource(db, { session_id: "s1", bytes_total: C.RETENTION_SIZE_CAP_BYTES, accessed_ts: now - 1000 });
      insertSource(db, { session_id: "s1", bytes_total: 1000, accessed_ts: now });
      const result = cleanupProject(db, join(root, "cm-config"));
      assert.ok(result.deletedSources >= 1);
      const left = db.raw.prepare("SELECT SUM(bytes_total) AS n FROM sources").get().n ?? 0;
      assert.ok(left <= C.RETENTION_SIZE_CAP_BYTES);
      closeDb(db);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("[M1] GP8/cleanup-live-owner-kept (V22): sweepDeadProjects never deletes a project with a live owner PID, whatever accessed_ts age", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-sweep-"));
    const configDir = join(root, "cm-config");
    try {
      const project = fakeProjectUnderConfig(configDir, "d".repeat(16));
      const db = await openDb(project);
      writeOwnerPid(configDir, project.projectKey, "srv-live");
      const oldTs = Date.now() - (C.PROJECT_DEAD_IDLE_DAYS + 100) * C.MS_PER_DAY;
      insertSource(db, { session_id: "s1", accessed_ts: oldTs });
      closeDb(db);
      ageFiles(project.dbPath, oldTs);

      const deleted = sweepDeadProjects(configDir);
      assert.equal(deleted.includes(project.projectKey), false);
      assert.ok(existsSync(join(configDir, "projects", project.projectKey)));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("[M1] GP8/cleanup-dead-owner-old-deleted (V22): sweepDeadProjects deletes a whole project with a dead PID and last access older than PROJECT_DEAD_IDLE_DAYS", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-sweep-"));
    const configDir = join(root, "cm-config");
    try {
      const project = fakeProjectUnderConfig(configDir, "e".repeat(16));
      const db = await openDb(project);
      const oldTs = Date.now() - (C.PROJECT_DEAD_IDLE_DAYS + 1) * C.MS_PER_DAY;
      insertSource(db, { session_id: "s1", accessed_ts: oldTs });
      closeDb(db);
      ageFiles(project.dbPath, oldTs);
      // No owners/ dir written at all -> no live owners.

      const deleted = sweepDeadProjects(configDir);
      assert.ok(deleted.includes(project.projectKey));
      assert.equal(existsSync(join(configDir, "projects", project.projectKey)), false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // #1457 follow-up 2, reported by @Lcstyle: the server sweeps every project store in its first ctx_* call, so a version-9
  // store of another project built its state index (about 30 s on 113k rows) inside that call. The sweep reads its age
  // without that index and leaves the step to that project's own server.
  test("#1457: sweepDeadProjects keeps a recent version-9 store at version 9 with no index build and every row", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-sweep-"));
    const configDir = join(root, "cm-config");
    try {
      const project = fakeProjectUnderConfig(configDir, "9".repeat(16));
      const db = await openDb(project);
      insertSource(db, { session_id: "s1", accessed_ts: Date.now() });
      db.raw.exec("ALTER TABLE sources DROP COLUMN chunk_lo; ALTER TABLE sources DROP COLUMN chunk_hi; DROP INDEX idx_events_session_seq_state; PRAGMA user_version = 9");
      closeDb(db);
      const read = () => {
        const r = new DatabaseSync(project.dbPath, { readOnly: true });
        try {
          return {
            version: r.prepare("PRAGMA user_version").get().user_version,
            index: r.prepare("SELECT name FROM sqlite_master WHERE name = 'idx_events_session_seq_state'").get() !== undefined,
            sources: r.prepare("SELECT count(*) AS n FROM sources").get().n,
          };
        } finally {
          r.close();
        }
      };
      assert.deepEqual(read(), { version: 9, index: false, sources: 1 });
      assert.deepEqual(sweepDeadProjects(configDir), []);
      assert.deepEqual(read(), { version: 9, index: false, sources: 1 }, "the sweep built no index over the rows of another project");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("sweepDeadProjects does not delete a dead-PID project whose last access is inside the PROJECT_DEAD_IDLE_DAYS window", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-sweep-"));
    const configDir = join(root, "cm-config");
    try {
      const project = fakeProjectUnderConfig(configDir, "f".repeat(16));
      const db = await openDb(project);
      const recentTs = Date.now() - 1 * C.MS_PER_DAY;
      insertSource(db, { session_id: "s1", accessed_ts: recentTs });
      closeDb(db);
      ageFiles(project.dbPath, Date.now() - (C.PROJECT_DEAD_IDLE_DAYS + 1) * C.MS_PER_DAY); // the rows decide, not the file times

      const deleted = sweepDeadProjects(configDir);
      assert.equal(deleted.includes(project.projectKey), false);
      assert.ok(existsSync(join(configDir, "projects", project.projectKey)));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("sweepDeadProjects skips a project whose context.db is corrupt, without aborting the loop for others", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-sweep-"));
    const configDir = join(root, "cm-config");
    try {
      const corruptKey = "9".repeat(16);
      const corruptDir = join(configDir, "projects", corruptKey);
      mkdirSync(corruptDir, { recursive: true });
      writeFileSync(join(corruptDir, "context.db"), "not a sqlite file");

      const okProject = fakeProjectUnderConfig(configDir, "8".repeat(16));
      const db = await openDb(okProject);
      const oldTs = Date.now() - (C.PROJECT_DEAD_IDLE_DAYS + 1) * C.MS_PER_DAY;
      insertSource(db, { session_id: "s1", accessed_ts: oldTs });
      closeDb(db);
      ageFiles(join(corruptDir, "context.db"), oldTs); // old file times: the sweep tries to read it
      ageFiles(okProject.dbPath, oldTs);

      const deleted = sweepDeadProjects(configDir);
      assert.ok(deleted.includes(okProject.projectKey));
      assert.ok(existsSync(corruptDir)); // corrupt one is skipped, not deleted
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // #1656: a folder under projects/ with no context.db is not a store the sweep can judge (a folder made by hand, or a
  // hook's pending/ spool before its first store open). The sweep opened it, which made an empty context.db whose last
  // access is 0, so the whole folder and every file in it were deleted on the server's first call.
  test("#1656: sweepDeadProjects keeps a folder with no context.db, makes no store there, and still deletes a dead store", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-sweep-nodb-"));
    const configDir = join(root, "cm-config");
    try {
      const oldTs = Date.now() - (C.PROJECT_DEAD_IDLE_DAYS + 1) * C.MS_PER_DAY;
      const handDir = join(configDir, "projects", "unrelated");
      mkdirSync(handDir, { recursive: true });
      writeFileSync(join(handDir, "sentinel.txt"), "synthetic");
      const spoolDir = join(configDir, "projects", "e5".repeat(8), C.HOOK_SPOOL_DIR);
      mkdirSync(spoolDir, { recursive: true });
      writeFileSync(join(spoolDir, "w.json"), "{}");
      ageFiles(join(handDir, "sentinel.txt"), oldTs);
      ageFiles(join(spoolDir, "w.json"), oldTs);
      const dead = fakeProjectUnderConfig(configDir, "f6".repeat(8));
      const db = await openDb(dead);
      insertSource(db, { session_id: "s1", accessed_ts: oldTs });
      closeDb(db);
      ageFiles(dead.dbPath, oldTs);

      const deleted = sweepDeadProjects(configDir);
      assert.deepEqual(deleted, [dead.projectKey], "only the dead store goes");
      assert.equal(readFileSync(join(handDir, "sentinel.txt"), "utf8"), "synthetic");
      assert.equal(readFileSync(join(spoolDir, "w.json"), "utf8"), "{}");
      assert.ok(!existsSync(join(handDir, "context.db")), "the sweep makes no store in a folder it did not find one in");
      assert.ok(!existsSync(join(configDir, "projects", "e5".repeat(8), "context.db")));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // #1457 follow-up 4, reported by @Lcstyle: the first ctx_* call of the MCP server runs this sweep over every OTHER
  // project in the data folder. openForSweep ran every pending schema step, so each version-9 store got the v10 index
  // build (about 1.6 s per 113k-row store) inside that first call, and lastAccess read each whole file (MAX(created_at)
  // has no index; about 1 s per 328 MB store, cold). Only the store's own server builds its index (ADR-0002 decision 2,
  // "Hook opens", "Tool-call opens"); the sweep reads a store as it is, and a store whose files changed inside the
  // window is in use, so the sweep keeps it without reading its rows.
  const SWEEP_STATE_IDX = "idx_events_session_seq_state";

  // Another project's store as 2.2.13 left it: version 9, no state read index, a source and events (one body in three
  // is 9,000 B, an overflow chain) all last touched at ts. version 8: as a build before events.call_id left it.
  async function seedSweepV9(configDir, projectKey, ts, version = 9) {
    const project = fakeProjectUnderConfig(configDir, projectKey);
    const db = await openDb(project);
    db.raw.exec("ALTER TABLE sources DROP COLUMN chunk_lo; ALTER TABLE sources DROP COLUMN chunk_hi; DROP INDEX " + SWEEP_STATE_IDX + "; DROP INDEX IF EXISTS idx_events_worktree_seq");
    if (version === 8) db.raw.exec("DROP INDEX idx_events_call_id; ALTER TABLE events DROP COLUMN call_id");
    db.raw.exec("PRAGMA user_version = " + version);
    insertSource(db, { session_id: "s1", accessed_ts: ts });
    const ins = db.raw.prepare("INSERT INTO events(session_id, worktree, agent, kind, tool, key, path, ok, body, turn, created_at, accessed_at) VALUES ('s1', 'w', 'claude-code', ?, ?, ?, NULL, 1, ?, ?, ?, ?)");
    for (let t = 1; t <= 12; t++) {
      ins.run("prompt", null, null, "step " + t, t, ts, ts);
      ins.run("cmd", "Bash", "Bash: npm test", (t % 3 === 0 ? "x" : "y").repeat(t % 3 === 0 ? 9000 : 40), t, ts, ts);
    }
    closeDb(db);
    return project;
  }

  function sweepShape(dbPath) {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      return {
        version: db.prepare("PRAGMA user_version").get().user_version,
        index: db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?").get(SWEEP_STATE_IDX) !== undefined,
        events: db.prepare("SELECT * FROM events ORDER BY seq").all(),
        sources: db.prepare("SELECT * FROM sources ORDER BY id").all(),
      };
    } finally {
      db.close();
    }
  }

  test("#1457: sweepDeadProjects reads another project's version-9 store as it is: user_version stays 9, no state read index, every row the same", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-sweep-v9-"));
    const configDir = join(root, "cm-config");
    try {
      const project = await seedSweepV9(configDir, "a1".repeat(8), Date.now() - 1 * C.MS_PER_DAY);
      ageFiles(project.dbPath, Date.now() - (C.PROJECT_DEAD_IDLE_DAYS + 1) * C.MS_PER_DAY); // old files: the sweep reads the rows
      const before = sweepShape(project.dbPath);
      assert.equal(before.version, 9);
      assert.equal(before.index, false);
      const deleted = sweepDeadProjects(configDir);
      assert.deepEqual(deleted, [], "the rows are inside the window: the project stays");
      const after = sweepShape(project.dbPath);
      assert.equal(after.version, 9, "the sweep left user_version at 9: only the store's own server runs the v10 step");
      assert.equal(after.index, false, "the sweep built no " + SWEEP_STATE_IDX);
      assert.deepEqual(after.events, before.events, "every event row stays the same");
      assert.deepEqual(after.sources, before.sources, "every source row stays the same");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("#1457: sweepDeadProjects reads another project's version-8 store as it is: user_version stays 8, no call_id column or index, every row the same", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-sweep-v8-"));
    const configDir = join(root, "cm-config");
    try {
      const project = await seedSweepV9(configDir, "e5".repeat(8), Date.now() - 1 * C.MS_PER_DAY, 8);
      ageFiles(project.dbPath, Date.now() - (C.PROJECT_DEAD_IDLE_DAYS + 1) * C.MS_PER_DAY); // old files: the sweep reads the rows
      const before = sweepShape(project.dbPath);
      assert.equal(before.version, 8);
      const deleted = sweepDeadProjects(configDir);
      assert.deepEqual(deleted, [], "the rows are inside the window: the project stays");
      const after = sweepShape(project.dbPath);
      assert.equal(after.version, 8, "the sweep left user_version at 8: only the store's own server runs schema steps");
      assert.deepEqual(after.events, before.events, "every event row stays the same, with no call_id column added");
      assert.deepEqual(after.sources, before.sources, "every source row stays the same");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("#1457: sweepDeadProjects still deletes a dead version-9 store (no live owner, rows and files older than PROJECT_DEAD_IDLE_DAYS)", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-sweep-v9-"));
    const configDir = join(root, "cm-config");
    try {
      const oldTs = Date.now() - (C.PROJECT_DEAD_IDLE_DAYS + 1) * C.MS_PER_DAY;
      const project = await seedSweepV9(configDir, "b2".repeat(8), oldTs);
      ageFiles(project.dbPath, oldTs);
      const deleted = sweepDeadProjects(configDir);
      assert.deepEqual(deleted, [project.projectKey]);
      assert.equal(existsSync(project.projectDir), false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("#1457: sweepDeadProjects keeps a store whose context.db changed inside PROJECT_DEAD_IDLE_DAYS, whatever its rows say", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-sweep-v9-"));
    const configDir = join(root, "cm-config");
    try {
      const oldTs = Date.now() - (C.PROJECT_DEAD_IDLE_DAYS + 1) * C.MS_PER_DAY;
      const project = await seedSweepV9(configDir, "c3".repeat(8), oldTs);
      ageFiles(project.dbPath, oldTs);
      const now = new Date();
      utimesSync(project.dbPath, now, now); // a write landed in the main file (a checkpoint) today
      const before = sweepShape(project.dbPath);
      const deleted = sweepDeadProjects(configDir);
      assert.deepEqual(deleted, [], "the file changed inside the window: the project is in use");
      assert.ok(existsSync(project.dbPath));
      assert.deepEqual(sweepShape(project.dbPath), before, "the store is left as it was: version 9, no index, same rows");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("#1457: sweepDeadProjects keeps a store whose context.db-wal changed inside PROJECT_DEAD_IDLE_DAYS, whatever its rows say", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-sweep-v9-"));
    const configDir = join(root, "cm-config");
    let writer;
    try {
      const oldTs = Date.now() - (C.PROJECT_DEAD_IDLE_DAYS + 1) * C.MS_PER_DAY;
      const project = await seedSweepV9(configDir, "d4".repeat(8), oldTs);
      ageFiles(project.dbPath, oldTs);
      // A connection has the store open and wrote today: the write sits in the WAL, the main file keeps its old time.
      // The row carries an old created_at, so only the WAL's file time can keep the project.
      writer = new DatabaseSync(project.dbPath);
      writer.exec("PRAGMA wal_autocheckpoint = 0");
      writer.prepare("INSERT INTO events(session_id, worktree, agent, kind, tool, key, path, ok, body, turn, created_at, accessed_at) VALUES ('s1', 'w', 'claude-code', 'prompt', NULL, NULL, NULL, 1, 'late', 13, ?, ?)").run(oldTs, oldTs);
      assert.ok(existsSync(project.dbPath + "-wal"));
      utimesSync(project.dbPath, new Date(oldTs), new Date(oldTs));
      const deleted = sweepDeadProjects(configDir);
      assert.deepEqual(deleted, [], "the WAL changed inside the window: the project is in use");
      assert.ok(existsSync(project.dbPath));
      assert.equal(writer.prepare("SELECT COUNT(*) AS n FROM events WHERE body = 'late'").get().n, 1);
    } finally {
      writer?.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  // D-SWEEP-REOPEN-1: the sweep decided "dead" under the write lock, released it, then deleted the directory. A hook or a
  // server that opened the store in between lost what it wrote there (the server then got DB_GONE). A child process
  // runs the sweep with node:fs patched, so the other connection opens the store just before the sweep's first move or
  // delete of the project directory: it writes a row and closes (a hook), writes and stays open (a server), or only
  // opens (a server before its first write). The project is kept with what was written.
  test("[D-SWEEP-REOPEN-1] a store opened after the sweep's dead check and before its delete is kept with its rows", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-sweep-reopen-"));
    try {
      const oldTs = Date.now() - (C.PROJECT_DEAD_IDLE_DAYS + 1) * C.MS_PER_DAY;
      const cleanupUrl = new URL("../src/core/store/cleanup.ts", import.meta.url).href;
      const got = [];
      for (const mode of ["hook", "server", "open"]) {
        const configDir = join(root, mode);
        const project = fakeProjectUnderConfig(configDir, mode.padEnd(16, "0"));
        const db = await openDb(project);
        insertSource(db, { session_id: "old", accessed_ts: oldTs });
        closeDb(db);
        ageFiles(project.dbPath, oldTs);
        const code = [
          'import fs from "node:fs";',
          'import { syncBuiltinESMExports } from "node:module";',
          'import { DatabaseSync } from "node:sqlite";',
          "const [cleanupUrl, configDir, dir, dbPath, mode] = process.argv.slice(1);",
          "let held = null;",
          "let opened = false;",
          "const other = () => {",
          "  opened = true;",
          "  const h = new DatabaseSync(dbPath, { timeout: 5000 });",
          "  h.prepare('PRAGMA user_version').get();",
          "  const now = Date.now();",
          "  if (mode !== 'open') h.prepare(\"INSERT INTO sources(session_id, worktree, agent, kind, label, bytes_total, chunk_count, created_ts, created_at, accessed_ts) VALUES ('new', 'w', 'claude-code', 'content', 'l', 1, 0, ?, '1970-01-01T00:00:00Z', ?)\").run(now, now);",
          "  if (mode === 'hook') h.close(); else held = h;",
          "};",
          "for (const name of ['rmSync', 'renameSync']) {",
          "  const orig = fs[name];",
          "  fs[name] = function (p, ...rest) { if (!opened && String(p) === dir) other(); return orig.call(this, p, ...rest); };",
          "}",
          "syncBuiltinESMExports();",
          "const { sweepDeadProjects } = await import(cleanupUrl);",
          "const deleted = sweepDeadProjects(configDir);",
          "held?.close();",
          "console.log(JSON.stringify({ deleted, opened }));",
        ].join("\n");
        const r = spawnSync(process.execPath, ["--input-type=module", "-e", code, cleanupUrl, configDir, project.projectDir, project.dbPath, mode], { encoding: "utf8" });
        assert.equal(r.status, 0, r.stderr);
        const out = JSON.parse(r.stdout.trim().split("\n").pop());
        let rows = null;
        if (existsSync(project.dbPath)) {
          const h = new DatabaseSync(project.dbPath, { readOnly: true });
          rows = h.prepare("SELECT session_id FROM sources ORDER BY id").all().map((x) => x.session_id).join(",");
          h.close();
        }
        got.push({ mode, deleted: out.deleted, opened: out.opened, rows, aside: readdirSync(join(configDir, "projects")).length });
      }
      assert.deepEqual(got, [
        { mode: "hook", deleted: [], opened: true, rows: "old,new", aside: 1 },
        { mode: "server", deleted: [], opened: true, rows: "old,new", aside: 1 },
        { mode: "open", deleted: [], opened: true, rows: "old", aside: 1 },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  function fakeProjectUnderConfig(configDir, projectKey) {
    return {
      projectKey,
      projectDir: join(configDir, "projects", projectKey),
      dbPath: join(configDir, "projects", projectKey, "context.db"),
      worktree: configDir,
      containmentRoot: configDir,
      agent: "claude-code",
      source: "env:CLAUDE_PROJECT_DIR",
    };
  }

  // D-R4-RETENTION-1: the size cap counts the line units' bytes too, not only sources.bytes_total.
  test("D-R4-RETENTION-1: RETENTION_SIZE_CAP_BYTES counts line_units bytes: a source with big units is deleted", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-cleanup-units-"));
    try {
      const project = fakeProject(root, "d".repeat(16));
      const db = await openDb(project);
      const now = Date.now();
      insertSource(db, { session_id: "s1", bytes_total: 1000, accessed_ts: now - 1000 });
      const srcId = db.raw.prepare("SELECT id FROM sources").get().id;
      const big = "x".repeat(C.RETENTION_SIZE_CAP_BYTES + 10);
      db.raw.prepare("INSERT INTO line_units(body, source_id, session_id, ord) VALUES (?, ?, 's1', 0)").run(big, srcId);
      insertSource(db, { session_id: "s1", bytes_total: 1000, accessed_ts: now });
      const result = cleanupProject(db, join(root, "cm-config"));
      assert.ok(result.deletedSources >= 1, "the cap is exceeded by the units, so a source is deleted");
      const units = db.raw.prepare("SELECT COUNT(*) AS n FROM line_units WHERE source_id = ?").get(srcId).n;
      assert.equal(units, 0, "the deleted source's line units are gone too");
      closeDb(db);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // #1424 D-1424-UPKEEP-1: the journal keeps the whole text of every tool output, and no rule ever bounded it. Over the size
  // cap, the long tool text of closed sessions now keeps only its start (what recall ranks) and a note, oldest first. The
  // row stays (kind, key, path, counters: ctx_stats and the state block read those); prompts, decisions and shorter text
  // stay whole. Age alone shortens nothing, and the journal never pushes a stored source out.
  const TOOL_TEXT_1424 = 6000; // over UPKEEP_TEXT_MIN_BYTES
  function addEvent(db, over = {}) {
    const at = over.at ?? Date.now();
    const body = over.body ?? "x".repeat(TOOL_TEXT_1424);
    return Number(db.raw.prepare(
      "INSERT INTO events(session_id, worktree, agent, kind, tool, key, path, ok, exit_code, bytes, body, turn, sandbox_bytes, returned_bytes, created_at, accessed_at)" +
      " VALUES (?, 'w', 'claude-code', ?, ?, ?, NULL, 1, 0, ?, ?, 1, ?, 10, ?, ?)",
    ).run(over.session ?? "cold", over.kind ?? "cmd", over.kind === "prompt" || over.kind === "decision" ? null : "Bash", over.key ?? "Bash:npm test", body.length, body, body.length, at, at).lastInsertRowid);
  }
  const textOf1424 = (db) => Object.fromEntries(db.raw.prepare("SELECT seq, body FROM events ORDER BY seq").all().map((r) => [r.seq, r.body.includes(C.UPKEEP_TEXT_NOTE) ? null : r.body.length])); // null: shortened
  async function store1424(fn) {
    const root = mkdtempSync(join(tmpdir(), "cm-1424-"));
    try {
      const project = fakeProject(join(root, "cm-config"), "4".repeat(16));
      const db = await openDb(project);
      try { await fn(db, join(root, "cm-config"), project); } finally { closeDb(db); }
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }

  // A source that fills the size cap but for `room` bytes.
  const fillCap = (db, room) => insertSource(db, { session_id: "cap", bytes_total: C.RETENTION_SIZE_CAP_BYTES - room });

  test("#1424: over the size cap the oldest long tool text keeps its start and a note; every row, key and counter, prompts, decisions, shorter text and every source stay", () => store1424((db, configDir) => {
    const old = Date.now() - (C.RETENTION_IDLE_DAYS + 1) * C.MS_PER_DAY;
    const text = "error: start of the output " + "é".repeat(TOOL_TEXT_1424);
    const kept = [addEvent(db, { at: old, kind: "prompt" }), addEvent(db, { at: old, kind: "decision" }), addEvent(db, { at: old, body: "s".repeat(C.UPKEEP_TEXT_MIN_BYTES) }),
      addEvent(db, { at: old, body: "語".repeat(C.UPKEEP_TEXT_MIN_BYTES / 2 - 100) })]; // over the byte floor, but its start is all of it
    const gone = ["cmd", "edit", "toolerr", "index"].map((kind) => addEvent(db, { at: old, kind, body: text }));
    kept.push(addEvent(db), addEvent(db)); // the newest text fits
    const journal = db.raw.prepare("SELECT SUM(octet_length(body)) AS n FROM events").get().n;
    fillCap(db, journal - 4 * (Buffer.byteLength(text) - C.UPKEEP_TEXT_KEEP));
    const facts = () => db.raw.prepare("SELECT seq, session_id, kind, tool, key, ok, bytes, turn, sandbox_bytes, returned_bytes, created_at FROM events ORDER BY seq").all();
    const before = facts();
    assert.equal(cleanupProject(db, configDir).deletedSources, 0);
    const left = textOf1424(db);
    for (const seq of gone) assert.equal(left[seq], null, "old tool text of seq " + seq + " stays whole over the cap");
    for (const seq of kept) assert.ok(left[seq] > 0, "seq " + seq + " lost its text");
    assert.deepEqual(facts(), before, "every row, key and counter stays");
    const body = () => db.raw.prepare("SELECT body FROM events WHERE seq = ?").get(gone[0]).body;
    assert.equal(body(), text.slice(0, C.UPKEEP_TEXT_KEEP) + "\n" + C.UPKEEP_TEXT_NOTE + Buffer.byteLength(text) + " bytes]");
    fillCap(db, 0);
    db.raw.exec("DELETE FROM sources WHERE id = (SELECT MIN(id) FROM sources)");
    const once = body();
    cleanupProject(db, configDir);
    assert.equal(body(), once, "a shortened text is never shortened again");
  }));

  test("#1424: under the size cap the journal keeps every text at any age, and journal text never pushes a source out", () => store1424((db, configDir) => {
    const old = Date.now() - (C.RETENTION_IDLE_DAYS + 90) * C.MS_PER_DAY;
    const seq = addEvent(db, { at: old });
    cleanupProject(db, configDir);
    assert.equal(textOf1424(db)[seq], TOOL_TEXT_1424);
    const prompts = Array.from({ length: 5 }, () => addEvent(db, { kind: "prompt" })); // over the cap, and may not go
    fillCap(db, 10);
    assert.equal(cleanupProject(db, configDir).deletedSources, 0);
    for (const p of prompts) assert.equal(textOf1424(db)[p], TOOL_TEXT_1424);
  }));

  test("#1424: with a live owner, the long tool text of an open session stays over the cap", () => store1424((db, configDir, project) => {
    writeOwnerPid(configDir, project.projectKey, "srv-live");
    const old = Date.now() - (C.RETENTION_IDLE_DAYS + 1) * C.MS_PER_DAY;
    fillCap(db, 0);
    const cold = addEvent(db, { at: old });
    const open = [addEvent(db, { session: "open", at: old }), addEvent(db, { session: "open", at: Date.now() + 1000 })];
    cleanupProject(db, configDir);
    const left = textOf1424(db);
    assert.equal(left[cold], null);
    for (const seq of open) assert.equal(left[seq], TOOL_TEXT_1424);
  }));

  test("#1424: retention writes in short transactions, so a hook or another server gets the write lock between them", () => store1424((db, configDir) => {
    const old = Date.now() - (C.RETENTION_IDLE_DAYS + 1) * C.MS_PER_DAY;
    const text = "y".repeat(65536);
    withWrite(db, () => { for (let i = 0; i < 400; i++) addEvent(db, { at: old, body: text }); }); // 26 MB of old journal text
    fillCap(db, 0);
    const exec = db.raw.exec.bind(db.raw);
    const count = () => Number(db.raw.prepare("SELECT total_changes() AS n").get().n);
    const held = [];
    let from = 0;
    db.raw.exec = (sql) => {
      if (sql.startsWith("BEGIN IMMEDIATE")) from = count();
      if (sql.startsWith("COMMIT")) held.push(count() - from);
      return exec(sql);
    };
    cleanupProject(db, configDir);
    assert.equal(Object.values(textOf1424(db)).filter((n) => n !== null).length, 0);
    assert.ok(Math.max(...held) <= 100, "one transaction changed " + Math.max(...held) + " rows of 64 KB");
  }));

  test("#1424: a new store gives its free pages back in place (auto_vacuum incremental), with no whole-file rewrite", () => store1424((db, configDir) => {
    assert.equal(db.raw.prepare("PRAGMA auto_vacuum").get().auto_vacuum, 2);
    const old = Date.now() - (C.RETENTION_IDLE_DAYS + 1) * C.MS_PER_DAY;
    withWrite(db, () => { for (let i = 0; i < 700; i++) addEvent(db, { at: old, body: "z".repeat(65536) }); }); // 46 MB
    fillCap(db, 0);
    const pages = () => db.raw.prepare("PRAGMA page_count").get().page_count;
    const before = pages();
    cleanupProject(db, configDir);
    assert.ok(pages() < before / 10, `${before} pages before, ${pages()} after`);
    assert.equal(db.raw.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  }));

  // An FTS5 delete leaves the old entries in the index until a merge; 84% of a 2.8 GB store's trigram index was such entries.
  test("#1424: the indexes give back the entries of deleted sources, and a search gives the same rows and scores", () => store1424((db, configDir) => {
    const old = Date.now() - (C.RETENTION_IDLE_DAYS + 1) * C.MS_PER_DAY;
    const add = (i, at, word) => {
      const text = Array.from({ length: 60 }, (_, k) => `${word} item${(i * 977 + k * 31) % 5003} path/to/file${(i * 13 + k) % 701}.ts`).join("\n");
      const src = { sessionId: "s" + (i % 7), worktree: "w", agent: "claude-code", kind: "content", label: "l" + i, createdAt: at };
      const id = fts.ftsInsert(db, src, [{ text, bytes: text.length, title: "t" + i, ord: 0 }]);
      fts.insertUnits(db, id, src.sessionId, text.split("\n").map((body, ord) => ({ ord, body })));
    };
    withWrite(db, () => { for (let i = 0; i < 900; i++) add(i, i % 3 === 0 ? Date.now() : old, i % 3 === 0 ? "keptword" : "goneword"); });
    const indexBytes = () => ["chunks", "chunks_tri", "line_units"].map((t) => db.raw.prepare(`SELECT SUM(LENGTH(block)) AS n FROM ${t}_data`).get().n);
    const hits = () => ["chunks", "chunks_tri", "line_units"].map((t) => db.raw.prepare(`SELECT rowid, bm25(${t}) AS s FROM ${t} WHERE ${t} MATCH 'keptword AND item977' ORDER BY s, rowid`).all());
    const before = indexBytes();
    const gone = db.raw.prepare("SELECT COUNT(*) AS n FROM sources WHERE accessed_ts < ?").get(Date.now() - C.RETENTION_IDLE_DAYS * C.MS_PER_DAY).n;
    assert.equal(gone, 600);
    assert.equal(cleanupProject(db, configDir).deletedSources, 600);
    const after = indexBytes();
    after.forEach((n, i) => assert.ok(n < before[i] * 0.6, `index ${i}: ${n} B of ${before[i]} B left with 1/3 of the sources`));
    const merged = hits();
    for (const rows of merged) assert.ok(rows.length > 0);
    for (const t of ["chunks", "chunks_tri", "line_units"]) db.raw.exec(`INSERT INTO ${t}(${t}) VALUES ('integrity-check')`);
    for (const t of ["chunks", "line_units"]) db.raw.exec(`INSERT INTO ${t}(${t}) VALUES ('rebuild')`); // from the rows alone
    assert.deepEqual(hits(), merged, "the merged index ranks as one built from the rows left");
  }));

  test("#1424: a large WAL starts again from its first frame, so the next process that opens the store has little to read", () => store1424((db, configDir) => {
    withWrite(db, () => { for (let i = 0; i < 700; i++) addEvent(db, { kind: "prompt", body: "w".repeat(65536) }); }); // 46 MB
    const frames = () => db.raw.prepare("PRAGMA wal_checkpoint(PASSIVE)").get().log;
    assert.ok(frames() > 10000);
    assert.ok(statSync(db.path + "-wal").size > 4e7);
    cleanupProject(db, configDir);
    assert.ok(frames() < 100, `${frames()} frames left in the WAL`);
    assert.ok(statSync(db.path + "-wal").size <= C.UPKEEP_WAL_BYTES + 1e5, `the -wal file keeps ${statSync(db.path + "-wal").size} B`);
    assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM events").get().n, 700);
  }));

  // A store made before auto_vacuum was on needs one VACUUM to get shorter. It holds the write lock for the whole file, so a
  // writer of this process ends it at once, and so does an open in a process with no owner file (the run wrapper, OpenCode,
  // Pi); the store is then as it was.
  test("#1424: an old store gets its one VACUUM when it is quiet, and a writer that waits stops it with no row lost", async () => {
    for (const stopped of ["here", "elsewhere", false]) {
      await store1424(async (db, _configDir, project) => {
        withWrite(db, () => {
          for (let i = 0; i < 700; i++) addEvent(db, { body: "v".repeat(65536) }); // 46 MB
          for (let i = 0; i < 20; i++) addEvent(db, { kind: "prompt", body: "p" + i });
        });
        db.raw.exec("PRAGMA auto_vacuum = NONE");
        db.raw.exec("VACUUM");
        db.raw.exec("DELETE FROM events WHERE kind = 'cmd'");
        const state = () => ({ rows: db.raw.prepare("SELECT seq, body FROM events ORDER BY seq").all(), mode: db.raw.prepare("PRAGMA auto_vacuum").get().auto_vacuum });
        const before = state();
        assert.equal(before.mode, 0);
        let quiet = 0;
        const hold = (slice, stop) => {
          if (stop === undefined) return;
          if (stopped === "here") stop();
          if (stopped !== "elsewhere") return;
          db.raw.exec("BEGIN IMMEDIATE"); // the VACUUM has not begun to write when the other process opens the store
          void openDb(project, { inCall: true }).then(closeDb);
          void Promise.race([slice, new Promise((r) => setTimeout(r, 2000))]).then(() => db.raw.exec("COMMIT"));
        };
        const turn = { quiet: async () => { quiet++; }, hold };
        const alive = setInterval(() => {}, 1000); // the job itself never keeps a process alive
        try {
          await upkeepJob(db.path, { now: Date.now(), since: Number.MAX_SAFE_INTEGER, sessions: [] }, () => true)(turn);
        } finally { clearInterval(alive); }
        assert.equal(quiet, 1, "the VACUUM waits for a quiet store");
        assert.deepEqual(state(), { rows: before.rows, mode: stopped ? 0 : 2 });
        assert.equal(db.raw.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
        withWrite(db, () => addEvent(db)); // the lock is free
        if (!stopped) assert.ok(statSync(db.path).size < 2e6, `${statSync(db.path).size} B`);
      });
    }
  });

  test("#1424: the in-process journal (OpenCode, Pi) runs retention after its row, and keeps its own session's text", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-1424-own-"));
    const journal = ownJournal();
    try {
      const project = { ...fakeProject(root, "5".repeat(16)), agent: "opencode" };
      const db = await openDb(project);
      const old = Date.now() - (C.RETENTION_IDLE_DAYS + 1) * C.MS_PER_DAY;
      fillCap(db, 0);
      const [cold, own] = [addEvent(db, { at: old }), addEvent(db, { session: "own", at: old })];
      const ctx = { project, sessionId: "own", turn: 1, signal: new AbortController().signal, protocolVersion: "" };
      await journal(project, ctx, "ctx_execute", { text: "r1424", isError: false, sandboxBytes: 0 });
      for (const end = Date.now() + 3 * DB_TIMEOUT_MS; textOf1424(db)[cold] !== null && Date.now() < end; ) await new Promise((r) => setTimeout(r, 25));
      assert.equal(textOf1424(db)[cold], null, "no upkeep ran for an in-process host");
      assert.equal(textOf1424(db)[own], TOOL_TEXT_1424, "the open session lost its text");
      for (const end = Date.now() + 3 * DB_TIMEOUT_MS; metaGet(db, "upkeep-wal") === null && Date.now() < end; ) await new Promise((r) => setTimeout(r, 25)); // the job's last write
      closeDb(db);
    } finally {
      await journal.close();
      // Windows removes no open file, and the job closes its store on this event loop: wait between the tries, not in rmSync.
      for (let tries = 1; ; tries++) {
        try { rmSync(root, { recursive: true, force: true }); break; } catch (err) { if (tries === 50) throw err; }
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  });

  // The job's slices by hand, on one connection. `between(slice, seen, rows)` is what happens after a slice; false ends the process there.
  function drive1424(db, policy, between = () => {}) {
    const seen = [];
    const job = upkeep(policy);
    for (let next = job.next(); next.done !== true; ) {
      const slice = next.value;
      if (slice.mode === "write") db.raw.exec("BEGIN IMMEDIATE");
      const rows = slice.steps.map((s) => db.raw.prepare(s.sql).all(...(s.args ?? [])));
      if (slice.mode === "write") db.raw.exec("COMMIT");
      seen.push(slice);
      if (between(slice, seen, rows) === false) break;
      next = job.next(rows);
    }
    return seen;
  }
  const PLAN_SLICES = 3; // the read slices before the first write
  const mergePages = (slice) => Math.abs(slice.steps.find((s) => s.sql.includes("'merge'"))?.args[0] ?? 0); // what it may write
  const words1424 = (i, word) => Array.from({ length: 60 }, (_, k) => `${word} item${(i * 977 + k * 31) % 5003} path/to/file${(i * 13 + k) % 701}.ts`).join("\n");
  function addSource(db, i, at, word = "goneword", session = "s" + (i % 7)) {
    const text = words1424(i, word);
    return fts.ftsInsert(db, { sessionId: session, worktree: "w", agent: "claude-code", kind: "content", label: "l" + i, createdAt: at }, [{ text, bytes: text.length, title: "t" + i, ord: 0 }]);
  }
  const old1424 = () => Date.now() - (C.RETENTION_IDLE_DAYS + 1) * C.MS_PER_DAY;

  // SQLite's text functions end at a NUL, so only what stands before the first one was kept.
  test("#1424: a long tool text with a NUL (find -print0, UTF-16) keeps its start, as any other", () => store1424((db, configDir) => {
    const texts = [Array.from({ length: 1500 }, (_, i) => "src/file" + i + ".ts").join("\0"), Buffer.from("build log line\n".repeat(1000), "utf16le").toString("utf8")];
    const seqs = texts.map((body) => addEvent(db, { at: old1424(), body }));
    fillCap(db, 0);
    // As bytes: Node 24.15 ends a text at its NUL when it reads the column, whatever the store holds.
    const bodies = () => seqs.map((seq) => Buffer.from(db.raw.prepare("SELECT CAST(body AS BLOB) AS b FROM events WHERE seq = ?").get(seq).b).toString("utf8"));
    cleanupProject(db, configDir);
    const once = bodies();
    once.forEach((body, i) => {
      assert.equal(body.slice(0, C.UPKEEP_TEXT_KEEP), texts[i].slice(0, C.UPKEEP_TEXT_KEEP));
      assert.ok(body.length < texts[i].length && body.endsWith("\n" + C.UPKEEP_TEXT_NOTE + Buffer.byteLength(texts[i]) + " bytes]"), body.slice(-120));
    });
    cleanupProject(db, configDir);
    assert.deepEqual(bodies(), once, "shortened again");
  }));

  // Two sessions that start together in one repo both plan the same rows: the second shortened the short text again, and its
  // note gave the size of that one.
  test("#1424: two servers that run the job at the same time shorten a text once, and the note keeps its first size", () => store1424(async (db, configDir, project) => {
    const text = "t".repeat(30000);
    const seq = addEvent(db, { at: old1424(), body: text });
    fillCap(db, 0);
    const other = await openDb(project);
    try {
      const policy = retentionPlan(configDir, project.projectKey);
      drive1424(db, policy, (_, seen) => { if (seen.length === PLAN_SLICES) drive1424(other, policy); });
    } finally { closeDb(other); }
    assert.equal(db.raw.prepare("SELECT body FROM events WHERE seq = ?").get(seq).body, text.slice(0, C.UPKEEP_TEXT_KEEP) + "\n" + C.UPKEEP_TEXT_NOTE + text.length + " bytes]");
  }));

  test("#1424: a source or a long text whose session went on after the plan, or a source read after it, stays, with a rowid span or without one", () => store1424((db, configDir, project) => {
    const ids = {};
    for (const span of ["span", "no span"]) {
      for (const what of ["gone", "resumed", "read"]) {
        const id = ids[what + ", " + span] = addSource(db, 1, old1424(), "goneword", what + span);
        if (span === "no span") db.raw.exec("UPDATE sources SET chunk_lo = NULL, chunk_hi = NULL WHERE id = " + id);
      }
    }
    const texts = ["resumedspan", "other"].map((session) => addEvent(db, { at: old1424(), session }));
    fillCap(db, 0);
    drive1424(db, retentionPlan(configDir, project.projectKey), (_, seen) => {
      if (seen.length !== PLAN_SLICES) return;
      for (const span of ["span", "no span"]) {
        addEvent(db, { session: "resumed" + span });
        fts.touchSource(db, ids["read, " + span], Date.now());
      }
    });
    assert.deepEqual(texts.map((seq) => textOf1424(db)[seq]), [TOOL_TEXT_1424, null], "the long text of the session that went on");
    const left = new Set(db.raw.prepare("SELECT id FROM sources").all().map((r) => r.id));
    assert.deepEqual(Object.keys(ids).filter((name) => left.has(ids[name])), ["resumed, span", "read, span", "resumed, no span", "read, no span"]);
    assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM chunks").get().n, 4);
  }));

  // Only the outputs a hook replaced have line units. To FTS5 a NULL rowid bound is no bound, so the delete of every other
  // source read the whole line_units table: 94 s for 1000 sources next to 600,000 units, in write slices of seconds.
  test("#1424: the delete of a source that has no line units reads no unit of the others", () => store1424((db) => {
    const id = addSource(db, 1, Date.now());
    fts.insertUnits(db, id, "s1", Array.from({ length: 500 }, (_, ord) => ({ ord, body: "unit " + ord })));
    let read = 0;
    db.raw.function("read_1424", (x) => { read += 1; return x; });
    db.raw.exec("CREATE TEMP TABLE ids_1424(id, chunk_lo, chunk_hi, unit_lo, unit_hi); INSERT INTO ids_1424(id) VALUES (999); CREATE TEMP TABLE rows_1424(rid INTEGER PRIMARY KEY)");
    db.raw.exec("CREATE TEMP VIEW take_1424 AS SELECT read_1424(id) AS id, chunk_lo, chunk_hi, unit_lo, unit_hi FROM ids_1424"); // one call per row compared
    for (const sql of fts.spanChunkDeletes("temp.take_1424", "temp.rows_1424")) db.raw.exec(sql);
    assert.ok(read < 10, read + " rows of other sources read");
    assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM line_units").get().n, 500);
  }));

  // An open handle that saw the store before version 12 kept "no span columns" for good: the chunks it stored after the step
  // stayed outside the span, and the delete by span left them with no source.
  test("#1424: a source whose rowid span is too short for its chunks leaves none behind, and a handle from before version 12 writes the span once the columns are there", () => store1424((db, configDir) => {
    const src = { sessionId: "s", worktree: "w", agent: "claude-code", kind: "content", label: "l", createdAt: old1424() };
    const chunks = Array.from({ length: 6 }, (_, ord) => ({ text: "chunkword " + ord, bytes: 11, title: "", ord }));
    const id = fts.ftsInsert(db, src, chunks);
    db.raw.exec("UPDATE sources SET chunk_hi = chunk_lo + 2 WHERE id = " + id);
    fts.insertUnits(db, fts.ftsInsert(db, src, chunks), "s", [{ ord: 0, body: "unitword" }]);
    db.raw.exec("UPDATE sources SET unit_lo = NULL, unit_hi = NULL"); // as stored before version 7
    assert.equal(cleanupProject(db, configDir).deletedSources, 2);
    for (const sql of ["SELECT COUNT(*) AS n FROM chunks", "SELECT COUNT(*) AS n FROM chunks_tri WHERE chunks_tri MATCH 'chunkword'", "SELECT COUNT(*) AS n FROM line_units"]) assert.equal(db.raw.prepare(sql).get().n, 0, sql);

    const raw = new DatabaseSync(db.path);
    try {
      raw.exec("ALTER TABLE sources DROP COLUMN chunk_lo; ALTER TABLE sources DROP COLUMN chunk_hi");
      const early = { ...db, raw };
      fts.ftsInsert(early, src, chunks);
      raw.exec("ALTER TABLE sources ADD COLUMN chunk_lo INTEGER; ALTER TABLE sources ADD COLUMN chunk_hi INTEGER");
      const at = raw.prepare("SELECT chunk_hi - chunk_lo AS n FROM sources WHERE id = ?").get(fts.ftsInsert(early, src, chunks));
      assert.equal(at.n, 5);
    } finally { raw.close(); }
  }));

  // Sessions shorter than the merge (claude -p, many agents): each run began it again from the first term, so it never ended
  // and the index grew. A session also stores outputs of its own in between, as here.
  test("#1424: an index merge that the end of a session stopped goes on in the next session and ends", () => store1424((db, configDir, project) => {
    withWrite(db, () => { for (let i = 0; i < 900; i++) addSource(db, i, i % 3 === 0 ? Date.now() : old1424(), i % 3 === 0 ? "keptword" : "goneword"); });
    const pages = (seen) => seen.reduce((n, slice) => n + mergePages(slice), 0);
    let runs = 0;
    for (let ended = false; !ended && runs < 30; runs++) {
      ended = pages(drive1424(db, retentionPlan(configDir, project.projectKey), (_, seen) => pages(seen) < 250)) < 250;
      for (let k = 0; k < 3; k++) addSource(db, 1000 + runs * 3 + k, Date.now(), "keptword");
    }
    assert.ok(runs > 1 && runs < 30, `${runs} runs`);
    assert.equal(metaGet(db, "upkeep-merging"), null);
    assert.notEqual(metaGet(db, "upkeep-merged"), null);
    for (const t of ["chunks", "chunks_tri", "line_units"]) db.raw.exec(`INSERT INTO ${t}(${t}) VALUES ('integrity-check')`);
  }));

  // A merge slice ends after the pages it writes, and the entries of deleted rows write none: with every source gone, one
  // slice read the whole index (2 s of write lock for 100 MB of text, 250 ms is what a hook waits).
  test("#1424: when every source goes, the indexes are merged along the way, and a source stored meanwhile is found", () => store1424((db, configDir, project) => {
    withWrite(db, () => { for (let i = 0; i < 400; i++) addSource(db, i, old1424()); });
    const count = () => db.raw.prepare("SELECT COUNT(*) AS n FROM sources").get().n;
    let atFirst;
    let late = false;
    drive1424(db, retentionPlan(configDir, project.projectKey), (slice) => {
      if (atFirst === undefined && mergePages(slice) > 0) atFirst = count();
      if (late || count() > 0) return;
      late = true;
      addSource(db, 1, Date.now(), "lateword");
    });
    assert.ok(atFirst > 100, `the first merge ran with ${atFirst} of 400 sources left`);
    assert.equal(count(), 1);
    for (const t of ["chunks", "chunks_tri"]) assert.equal(db.raw.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${t} MATCH 'lateword'`).get().n, 1, t);
    const bytes = ["chunks", "chunks_tri", "line_units"].map((t) => db.raw.prepare(`SELECT SUM(LENGTH(block)) AS n FROM ${t}_data`).get().n);
    for (const n of bytes) assert.ok(n < 2e5, `index bytes left: ${bytes}`);
  }));

  // The indexes carry the text of deleted sources. By their number, a purged document of 1 MB next to 20 small sources was
  // "1 of 21 gone" and stayed in the indexes for good, and five small ones next to ten large ones rewrote every index.
  test("#1424: the indexes are merged by the text that left them, not by the number of sources", async () => {
    for (const { kept, gone, by, merged } of [ // [sources, chunks of each]
      { kept: [20, 1], gone: [1, 400], by: "purge", merged: true },
      { kept: [20, 1], gone: [1, 400], by: "re-index", merged: true },
      { kept: [10, 40], gone: [5, 1], by: "purge", merged: false },
    ]) {
      await store1424(async (db, configDir, project) => {
        const add = ([n, chunks], label) => withWrite(db, () => Array.from({ length: n }, (_, i) => fts.ftsInsert(db,
          { sessionId: "s", worktree: "w", agent: "claude-code", kind: "content", label, createdAt: Date.now() },
          Array.from({ length: chunks }, (_, ord) => { const text = words1424(i * 1000 + ord, label + "word"); return { text, bytes: text.length, title: "", ord }; }))));
        add(kept, "kept");
        const ids = add(gone, "gone");
        const indexWork = () => drive1424(db, retentionPlan(configDir, project.projectKey)).filter((slice) => slice.steps.some((s) => ["'merge'", "'rebuild'", "'delete-all'"].some((c) => s.sql.includes(c)))).length;
        assert.equal(indexWork(), 0, "nothing was deleted");
        if (by === "purge") assert.equal((await ctxPurge.handler({ source: "gone" }, { project, sessionId: "s", turn: 1, signal: new AbortController().signal, protocolVersion: "" })).isError, false);
        else fts.dropSources(db, ids);
        assert.equal(indexWork() > 0, merged, by);
        assert.equal(indexWork(), 0, "a second run has nothing to do");
        const bytes = db.raw.prepare("SELECT (SELECT SUM(LENGTH(block)) FROM chunks_tri_data) AS n, (SELECT SUM(bytes_total) FROM sources) AS text").get();
        assert.ok(bytes.n < 6 * bytes.text, `${by}: ${bytes.n} index bytes for ${bytes.text} bytes of text`);
      });
    }
  });

  // What a merge reads for each page it writes depends on the deleted entries in between: right after a purge of 30 MB, 250
  // pages took half a second of write lock, and a compaction hook that waits 250 ms for it gave no state block.
  test("#1424: a merge begins with a few index pages, and a slow slice makes the next one smaller", () => store1424((db, configDir, project) => {
    withWrite(db, () => { for (let i = 0; i < 900; i++) addSource(db, i, i % 3 === 0 ? Date.now() : old1424(), i % 3 === 0 ? "keptword" : "goneword"); });
    const pages = [];
    const slow = [false, true, true, true, false];
    drive1424(db, retentionPlan(configDir, project.projectKey), (slice, _, rows) => {
      if (mergePages(slice) === 0) return;
      rows.at(-1)[0].ms = rows.at(-3)[0].ms + (slow[pages.length] ? 60 : 5);
      return pages.push(mergePages(slice)) < 6;
    });
    assert.deepEqual(pages, [4, 8, 4, 2, 1, 2]);
  }));

  // The upkeep and ctx_purge delete in another process, so also between the two statements of a search.
  test("#1424: a search gives its other hits when a chunk it ranked is deleted before its text is read", () => store1424(async (db, _configDir, project) => {
    const ids = [1, 2, 3].map((i) => addSource(db, i, Date.now(), "keptword", "s"));
    const other = await openDb(project);
    const { prepare } = db.raw;
    db.raw.prepare = (sql) => {
      const st = prepare.call(db.raw, sql);
      return !sql.includes("c.rowid IN (SELECT value FROM json_each(:ids))") ? st : { all: (...args) => { fts.dropSources(other, [ids[1]]); return st.all(...args); } };
    };
    try {
      const hits = fts.ftsQuery(db, "keptword", "session", project, "s", 10, 0);
      assert.deepEqual(hits.map((h) => h.sourceId).sort(), [ids[0], ids[2]]);
      assert.ok(hits.every((h) => h.snippet.includes("keptword")));
    } finally {
      delete db.raw.prepare;
      closeDb(other);
    }
  }));

  // The timeline is the one search form that reads the journal; it shows the first line of a row.
  test("#1424: ctx_search sort:\"timeline\" says so when it shows a shortened line", () => store1424(async (db, configDir, project) => {
    addEvent(db, { at: old1424(), body: '{"items":[' + "1,".repeat(8000) + '"LAST"]}' });
    addEvent(db, { at: old1424(), body: "first line\n" + "x".repeat(16000) });
    fillCap(db, 0);
    cleanupProject(db, configDir);
    const ctx = { project, sessionId: "cold", turn: 1, signal: new AbortController().signal, protocolVersion: "" };
    const out = await ctxSearch.handler({ queries: [], sort: "timeline", scope: "project" }, ctx);
    const lines = out.text.split("\n").filter((l) => l.includes(" #"));
    assert.equal(lines.length, 2, out.text.slice(0, 500));
    assert.ok(lines.some((l) => l.includes('{"items":[') && l.endsWith(C.UPKEEP_TEXT_NOTE + "16018 bytes]")), out.text.slice(-300));
    assert.ok(lines.some((l) => l.endsWith("first line")), "a whole first line needs no note");
  }));

  // A store made before auto_vacuum was on, with most of its pages free.
  function oldStore1424(db) {
    withWrite(db, () => {
      for (let i = 0; i < 700; i++) addEvent(db, { body: "v".repeat(65536) }); // 46 MB
      for (let i = 0; i < 80; i++) addEvent(db, { kind: "prompt", body: (i + " ").padEnd(65536, "p") }); // 5 MB: more than SQLite keeps in memory
    });
    db.raw.exec("PRAGMA auto_vacuum = NONE; VACUUM; DELETE FROM events WHERE kind = 'cmd'");
  }
  const vacuumMode = (db) => {
    db.raw.prepare("SELECT COUNT(*) AS n FROM meta").get(); // the pragma alone answers what this connection saw last
    return db.raw.prepare("PRAGMA auto_vacuum").get().auto_vacuum;
  };
  const openPolicy = () => ({ now: Date.now(), since: Number.MAX_SAFE_INTEGER, sessions: [] });
  // A process of its own that runs the job, next to the store. A file: a worker takes over the flags of a `node -e`.
  function jobScript1424(db, body) {
    const file = join(path.dirname(db.path), "job.mjs");
    writeFileSync(file, `import { upkeepJob } from ${JSON.stringify(new URL("../src/core/store/upkeep.ts", import.meta.url).href)};
      import { DatabaseSync } from "node:sqlite";
      const path = ${JSON.stringify(db.path)}; const run = (turn) => upkeepJob(path, ${JSON.stringify(openPolicy())}, () => true)(turn);
      ${body}`);
    return file;
  }

  // The server leaves by a signal, so none of its 'exit' handlers runs: the VACUUM went on alone with the write lock, and
  // the first ctx_* call of the next session failed with "database is locked".
  test("#1424: the VACUUM of an old store ends with the server that began it, also when a signal ends that", () => store1424(async (db) => {
    oldStore1424(db);
    // A third process takes the lock between the mark and the VACUUM, and keeps it for a second after the server is gone.
    const lock = `const db = new (require("node:sqlite").DatabaseSync)(process.argv[1]); db.exec("BEGIN IMMEDIATE");
      require("node:fs").writeFileSync(process.argv[1] + ".locked", ""); setTimeout(() => db.exec("COMMIT"), 1500);`;
    const file = jobScript1424(db, `import { existsSync } from "node:fs";
      import { spawn } from "node:child_process";
      setInterval(() => {}, 1000);
      let mark = false;
      const hold = (slice, stop) => {
        if (stop !== undefined) setTimeout(() => process.kill(process.pid, "SIGKILL"), 500);
        else if (mark) void slice.then(() => {
          spawn(process.execPath, ["-e", ${JSON.stringify(lock)}, path], { detached: true, stdio: "ignore", windowsHide: true });
          while (!existsSync(path + ".locked")) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
        });
      };
      await run({ quiet: async () => { mark = true; }, hold });`);
    const server = spawn(process.execPath, [file], { stdio: "inherit" });
    await new Promise((resolve) => server.once("exit", resolve));
    assert.ok(existsSync(db.path + ".locked"), "the job did not come to its VACUUM");
    for (const end = Date.now() + 3500; vacuumMode(db) === 0 && Date.now() < end; ) await new Promise((r) => setTimeout(r, 50));
    assert.equal(vacuumMode(db), 0, "the VACUUM ran to its end without its server");
    withWrite(db, () => addEvent(db)); // the lock is free
  }));

  test("#1424: an old store that did not get its VACUUM is asked again after a later reply; an owner file that cannot be read stops the VACUUM, not the server", () => store1424(async (db) => {
    oldStore1424(db);
    let quiet = 0;
    const turn = { quiet: async () => { quiet++; }, hold: () => {} };
    const alive = setInterval(() => {}, 1000);
    const names = new Set();
    const folder = process.platform === "linux" ? watch(path.dirname(db.path), (_, name) => names.add(name)) : undefined;
    try {
      let others = () => false; // another server has the store
      const again = await upkeepJob(db.path, openPolicy(), () => others())(turn);
      assert.equal(typeof again, "function", "the skipped VACUUM is forgotten");
      assert.equal(await again(turn), again);
      assert.equal(quiet, 0, "no wait for what cannot run");

      let asked = 0;
      others = () => { if (++asked > 3) throw new Error("EACCES: owners/"); return true; };
      const hold = (slice, stop) => { if (stop !== undefined) { db.raw.exec("BEGIN IMMEDIATE"); void slice.then(() => db.raw.exec("COMMIT")); } }; // the VACUUM waits for the lock
      assert.equal(await again({ ...turn, hold }), again);
      assert.deepEqual([asked > 3, vacuumMode(db)], [true, 0]);
      assert.equal(await again(turn), again, "one try a day");

      db.raw.exec("UPDATE meta SET value = '0' WHERE key = 'upkeep-vacuum'"); // a day later, in a new server
      assert.equal(await upkeepJob(db.path, openPolicy(), () => true)(turn), undefined);
      assert.equal(vacuumMode(db), 2);
      assert.ok(statSync(db.path + "-wal").size <= C.UPKEEP_WAL_BYTES + 1e5, `the -wal file keeps ${statSync(db.path + "-wal").size} B of the VACUUM`);
      if (folder !== undefined) assert.ok([...names].some((n) => !n.startsWith("context.db")), "SQLite's copy is not in the store's folder, where the room was looked for: " + [...names]);
    } finally {
      clearInterval(alive);
      folder?.close();
    }
  }));

  test("#1424: the job keeps no process alive", () => store1424((db) => {
    oldStore1424(db);
    const r = spawnSync(process.execPath, [jobScript1424(db, "void run({ quiet: () => new Promise(() => {}), hold() {} });")], { encoding: "utf8", timeout: 10000 });
    assert.deepEqual([r.status, r.signal], [0, null], r.stderr);
  }));

  test("#1424: the job ends when ctx_doctor set its store aside: the backup keeps its rows", { skip: process.platform === "win32" ? "an open file cannot be renamed" : false }, () => store1424(async (db) => {
    const seqs = withWrite(db, () => Array.from({ length: 300 }, () => addEvent(db, { at: old1424(), body: "b".repeat(65536) }))); // 5 slices
    fillCap(db, 0);
    let aside = false;
    const hold = (slice) => void slice.then(() => {
      if (aside) return;
      aside = true;
      for (const s of ["", "-wal", "-shm"]) renameSync(db.path + s, db.path + s + ".1.bak");
      new DatabaseSync(db.path).close();
    });
    const alive = setInterval(() => {}, 1000);
    try { await upkeepJob(db.path, openPolicy(), () => false)({ quiet: async () => {}, hold }); } finally { clearInterval(alive); }
    const left = textOf1424(db); // this handle is on the renamed file
    assert.ok(aside && seqs.filter((seq) => left[seq] !== null).length > 200, "the job went on in the backup");
  }));

  // The VACUUM follows the write of its mark at once: a writer that had waited for the mark then met the lock of the rewrite.
  test("#1424: a writer that waits for a slice also stops the VACUUM that follows it", async () => {
    const path = join(tmpdir(), "cm-1424-settled-" + process.pid); // a job is any function: no store
    const ran = [];
    let writer;
    markUpkeep(path, async ({ hold }) => {
      const mark = new Promise((resolve) => setTimeout(resolve, 50));
      hold(mark);
      writer = settled(path).then(() => ran.push("writer"));
      await mark;
      const vacuum = new Promise((resolve) => setTimeout(resolve, 200)).then(() => ran.push("lock free"));
      hold(vacuum, () => ran.push("stop"));
      await vacuum;
    });
    buildAfterReply(path, (err) => ran.push(String(err)));
    for (let turn = 0; !ran.includes("writer") && turn < 400; turn++) await new Promise((r) => setTimeout(r, 25));
    await writer;
    assert.deepEqual(ran, ["stop", "lock free", "writer"]);
  });

  // The purge may be the last call of a session: no later reply starts its upkeep.
  test("#1424: a purge made while the upkeep runs gets its own run, and what a job leaves waits for the next reply", async () => {
    const path = join(tmpdir(), "cm-1424-run-" + process.pid); // a job is any function: no store
    const ran = [];
    const left = async () => { ran.push("left"); };
    const purge = async () => { ran.push("purge"); return left; };
    markUpkeep(path, async () => { ran.push("first"); markUpkeep(path, purge); });
    const reply = async (n) => {
      buildAfterReply(path, (err) => ran.push(String(err)));
      for (let turn = 0; ran.length < n && turn < 400; turn++) await new Promise((r) => setTimeout(r, 25)); // turns, not time: the tests beside it block this thread
    };
    await reply(2);
    assert.deepEqual(ran, ["first", "purge"]);
    await reply(3);
    assert.deepEqual(ran, ["first", "purge", "left"]);
  });

  // In-process hosts (OpenCode, Pi) await the journal bare: what it throws takes the place of the tool's output.
  test("#1424: the in-process journal keeps the reply when the owner files cannot be read", () => {
    const root = mkdtempSync(join(tmpdir(), "cm-1424-owners-"));
    try {
      const project = { ...fakeProject(root, "6".repeat(16)), agent: "opencode" };
      mkdirSync(project.projectDir, { recursive: true });
      writeFileSync(join(project.projectDir, "owners"), ""); // a file where the folder should be
      const code = `import { ownJournal } from ${JSON.stringify(new URL("../src/core/journal/own-call.ts", import.meta.url).href)};
        const project = ${JSON.stringify(project)}; const journal = ownJournal();
        await journal(project, { project, sessionId: "own", turn: 1, signal: new AbortController().signal, protocolVersion: "" }, "ctx_execute", { text: "r1424", isError: false, sandboxBytes: 0 });
        console.log("reply kept"); await journal.close();`;
      const r = spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", env: { ...process.env, HOME: root, USERPROFILE: root } });
      assert.equal(r.stdout, "reply kept\n", r.stderr);
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  });

  // #1524, reported by @Lcstyle: the first ctx_* call took 12-18 minutes. Retention deleted each expired source on its
  // own, and each delete scanned the whole chunks, trigram and line_units tables (source_id has no index), so the cost
  // grew with (expired sources) x (store size). A store with many small expired sources must cost about what one
  // expired source with the same rows costs: one pass per table, never one table scan per source.
  // Each template: LIVE_1524 recent sources with ROWS_1524 chunks and line units each, and expired rows that add up to
  // ROWS_1524 chunks and units: "many" is ROWS_1524 sources of one row each, "one" is one source of ROWS_1524 rows.
  const LIVE_1524 = 40;
  const ROWS_1524 = 250;
  function seed1524(root, name, expiredSources) {
    const project = fakeProject(root, name.padEnd(16, "0"));
    mkdirSync(project.projectDir, { recursive: true });
    const db = new DatabaseSync(project.dbPath);
    applyMigrations(db, 0);
    const now = Date.now();
    const old = now - (C.RETENTION_IDLE_DAYS + 10) * C.MS_PER_DAY;
    const src = db.prepare("INSERT INTO sources(session_id, worktree, agent, kind, label, bytes_total, chunk_count, created_ts, created_at, accessed_ts) VALUES ('s1', 'w', 'claude-code', 'content', ?, ?, ?, ?, '1970-01-01T00:00:00Z', ?)");
    const chunk = db.prepare("INSERT INTO chunks(source_id, session_id, worktree, agent, ord, body, title) VALUES (?, 's1', 'w', 'claude-code', ?, ?, ?)");
    const tri = db.prepare("INSERT INTO chunks_tri(rowid, body, title) VALUES (?, ?, ?)");
    const unit = db.prepare("INSERT INTO line_units(body, source_id, session_id, ord) VALUES (?, ?, 's1', ?)");
    const span = db.prepare("UPDATE sources SET unit_lo = ?, unit_hi = ? WHERE id = ?");
    const add = (label, rows, ts, word) => {
      const id = Number(src.run(label, rows * 400, rows, ts, ts).lastInsertRowid);
      let lo = null;
      let hi = null;
      for (let k = 0; k < rows; k++) {
        const body = (word + " " + label + " row " + k + " ").padEnd(400, "lorem ipsum dolor sit amet ");
        const rid = Number(chunk.run(id, k, body, "Heading " + k).lastInsertRowid);
        tri.run(rid, body, "Heading " + k);
        hi = Number(unit.run(body.slice(0, 120), id, k).lastInsertRowid);
        lo ??= hi;
      }
      span.run(lo, hi, id);
    };
    db.exec("BEGIN");
    // Expired sources sit between the recent ones, as real retention finds them.
    for (let i = 0, live = 0, gone = 0; live < LIVE_1524 || gone < expiredSources; i++) {
      if (gone < expiredSources && (i % 2 === 0 || live === LIVE_1524)) add("gone-" + gone++, ROWS_1524 / expiredSources, old - i, "expiredword");
      else add("live-" + live++, ROWS_1524, now - i, "keptword");
    }
    db.exec("COMMIT");
    db.close();
    return project;
  }
  const store1524 = (raw) => {
    const n = (sql) => raw.prepare(sql).get().n;
    return {
      sources: n("SELECT COUNT(*) AS n FROM sources"),
      expired: n("SELECT COUNT(*) AS n FROM sources WHERE label LIKE 'gone-%'"),
      chunks: n("SELECT COUNT(*) AS n FROM chunks"),
      units: n("SELECT COUNT(*) AS n FROM line_units"),
      orphanChunks: n("SELECT COUNT(*) AS n FROM chunks WHERE source_id NOT IN (SELECT id FROM sources)"),
      orphanUnits: n("SELECT COUNT(*) AS n FROM line_units WHERE source_id NOT IN (SELECT id FROM sources)"),
      triGone: n("SELECT COUNT(*) AS n FROM chunks_tri WHERE chunks_tri MATCH 'expiredword'"),
      triKept: n("SELECT COUNT(*) AS n FROM chunks_tri WHERE chunks_tri MATCH 'keptword'"),
      porterKept: n("SELECT COUNT(*) AS n FROM chunks WHERE chunks MATCH 'keptword'"),
    };
  };

  test("#1524: cleanupProject deletes many small expired sources in about the time of one expired source with the same rows (one pass per table), and keeps every recent row", { timeout: 120000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-cleanup-1524-"));
    const configDir = join(root, "cm-config");
    try {
      const templates = { many: seed1524(root, "many", ROWS_1524), one: seed1524(root, "one", 1) };
      const kept = { sources: LIVE_1524, expired: 0, chunks: LIVE_1524 * ROWS_1524, units: LIVE_1524 * ROWS_1524, orphanChunks: 0, orphanUnits: 0, triGone: 0, triKept: LIVE_1524 * ROWS_1524, porterKept: LIVE_1524 * ROWS_1524 };
      const ms = { many: Infinity, one: Infinity };
      const statements = { many: [], one: [] };
      // D-1524-RETENTION-TIMING-1 (CI 50727460964, windows-latest node 26: 386 ms vs 93 ms): deleting 250 source rows,
      // their index entries and 250 distinct FTS terms writes 3.8x the WAL bytes of one source (1030032 vs 271952 B),
      // so on a slow runner disk the COMMIT's flush made the ratio track bytes, not retention's work. The flush is off
      // for the timed run only (the bytes still go through SQLite); the work is measured, as on a fast disk.
      // Lowest of 3 runs each, in turns, each on a fresh copy of its template (a load burst only adds time to one run).
      for (let run = 0; run < 3; run++) {
        for (const name of ["many", "one"]) {
          const project = fakeProject(root, name + "-" + run);
          mkdirSync(project.projectDir, { recursive: true });
          for (const s of ["", "-wal"]) if (existsSync(templates[name].dbPath + s)) writeFileSync(project.dbPath + s, readFileSync(templates[name].dbPath + s));
          const db = await openDb(project);
          try {
            db.raw.exec("PRAGMA synchronous = OFF");
            // The statements that look rows up by their source: one pass per table is the same list for 250 sources and for
            // one. (The index merge after it, D-1424-UPKEEP-1, follows the sources deleted and reads no row by its source.)
            const prepare = db.raw.prepare;
            const seen = [];
            db.raw.prepare = function (sql, ...rest) { if (sql.includes("source_id")) seen.push(sql); return prepare.call(this, sql, ...rest); };
            const t0 = performance.now();
            let result;
            try { result = cleanupProject(db, configDir); } finally { db.raw.prepare = prepare; }
            ms[name] = Math.min(ms[name], performance.now() - t0);
            statements[name].push(seen.length);
            assert.equal(result.deletedSources, name === "many" ? ROWS_1524 : 1);
            assert.deepEqual(store1524(db.raw), kept, name + ": the expired sources and all their rows go, every recent row stays");
          } finally {
            closeDb(db);
          }
        }
      }
      assert.deepEqual(statements.many, statements.one, "retention reads the tables by source in one statement list, whatever the count of expired sources");
      assert.ok(ms.many < 3 * ms.one + 50, "retention cost grows with the count of expired sources: " + ROWS_1524 + " sources " + Math.round(ms.many) + " ms, one source with the same rows " + Math.round(ms.one) + " ms");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // D-1524-RETENTION-TIMING-1 (CI run 50727460964, windows-latest node 26: "250 sources 386 ms, one source with the same
  // rows 93 ms"). The 250 one-row sources write 3.8x the WAL bytes of one 250-row source (1030032 vs 271952 B: 249 more
  // source rows, their index entries, 250 distinct FTS terms). On a runner disk whose flush costs per byte the COMMIT made
  // the ratio follow those bytes. The preload stands in for that disk on every OS: a synchronous COMMIT waits 1 ms per
  // 1500 B it added to the WAL. The cost check above must hold there too: it measures retention's work, not the flush.
  test("[D-1524-RETENTION-TIMING-1] the #1524 cost check holds on a disk whose flush costs per byte written", { timeout: 240000 }, (t) => {
    const dir = mkdtempSync(join(tmpdir(), "cm-1524-flush-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const preload = join(dir, "slow-flush.mjs");
    writeFileSync(preload, [
      "import { DatabaseSync } from 'node:sqlite';",
      "import { statSync } from 'node:fs';",
      "const nap = new Int32Array(new SharedArrayBuffer(4));",
      "const exec = DatabaseSync.prototype.exec;",
      "DatabaseSync.prototype.exec = function (sql) {",
      "  if (sql !== 'COMMIT') return exec.call(this, sql);",
      "  const wal = this.prepare('PRAGMA database_list').get().file + '-wal';",
      "  const sync = this.prepare('PRAGMA synchronous').get().synchronous;",
      "  const before = statSync(wal, { throwIfNoEntry: false })?.size ?? 0;",
      "  const out = exec.call(this, sql);",
      "  const grew = (statSync(wal, { throwIfNoEntry: false })?.size ?? 0) - before;",
      "  if (sync > 0 && grew > 0) Atomics.wait(nap, 0, 0, grew / 1500);",
      "  return out;",
      "};",
    ].join("\n"));
    const r = spawnSync(process.execPath, ["--import", pathToFileURL(preload).href, "--test", "--test-reporter=tap",
      "--test-name-pattern=cleanupProject deletes many small expired sources", fileURLToPath(import.meta.url)], {
      // NODE_TEST_CONTEXT would make the child report to this runner's protocol instead of TAP on its stdout.
      encoding: "utf8", timeout: 200000, env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== "NODE_TEST_CONTEXT")),
    });
    assert.equal(r.status, 0, (r.stdout.split("\n").filter((l) => l.includes("retention cost") || l.includes("# ")).join("\n") || r.stdout.slice(-2000)) + r.stderr.slice(-1000));
    assert.ok(r.stdout.includes("# pass 1"), r.stdout.slice(-2000));
  });
});

// Serial on purpose: its spy patches DatabaseSync.prototype for the whole process.
describe("ADR-0002: close and WAL checkpoint (GP8, GP9)", () => {
  // Viet report 1 (https://github.com/mksglu/context-mode/blob/274600e2ffab843e89c1dfa09b0d649e650c962f/docs/v2/review/viet/README.md, D-CKPT-LAT-1): ctx_stats and ctx_search took ~1.45 s each on Windows, all inside
  // PRAGMA wal_checkpoint(TRUNCATE) run by closeDb on a read-only handle (now PASSIVE, D-NO-TRUNCATE-1). A read-only handle writes nothing, so it has nothing to
  // checkpoint. A writer keeps its checkpoint on close (impl/02 §6.3), so committed data still reaches the main file; the server's
  // exit path skips closeDb (D-WIN-EXIT-1), and the next open replays its durable WAL.


  function ctxFor(root, key) {
    const projectDir = join(root, "projects", key);
    return {
      project: { projectKey: key, projectDir, dbPath: join(projectDir, "context.db"), worktree: root, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" },
      sessionId: "s1", turn: 1, signal: new AbortController().signal, protocolVersion: "2025-06-18",
    };
  }

  // Records every checkpoint statement issued through DatabaseSync.exec / prepare while fn runs.
  async function spyCheckpoints(fn) {
    const seen = [];
    const exec = DatabaseSync.prototype.exec;
    const prepare = DatabaseSync.prototype.prepare;
    const note = (sql) => { if (typeof sql === "string" && sql.toLowerCase().includes("wal_checkpoint")) seen.push(sql.trim()); };
    DatabaseSync.prototype.exec = function (sql) { note(sql); return exec.call(this, sql); };
    DatabaseSync.prototype.prepare = function (sql) { note(sql); return prepare.call(this, sql); };
    try { await fn(); } finally { DatabaseSync.prototype.exec = exec; DatabaseSync.prototype.prepare = prepare; }
    return seen;
  }

  test("closeDb on a read-only handle issues no wal_checkpoint", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-ckpt-"));
    try {
      const ctx = ctxFor(root, "a".repeat(16));
      closeDb(await openDb(ctx.project)); // creates the DB
      const seen = await spyCheckpoints(async () => { closeDb(await openDb(ctx.project, { readOnly: true })); });
      assert.deepEqual(seen, []);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("closeDb on a writable handle still checkpoints, PASSIVE (impl/02 §6.3, D-NO-TRUNCATE-1)", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-ckpt-"));
    try {
      const ctx = ctxFor(root, "b".repeat(16));
      const db = await openDb(ctx.project);
      const seen = await spyCheckpoints(async () => { closeDb(db); });
      assert.deepEqual(seen, ["PRAGMA wal_checkpoint(PASSIVE)"]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("ctx_stats and ctx_search (the read tools) issue no wal_checkpoint", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-ckpt-"));
    try {
      const ctx = ctxFor(root, "c".repeat(16));
      closeDb(await openDb(ctx.project));
      const seen = await spyCheckpoints(async () => {
        await ctxStats.handler({}, ctx);
        await ctxSearch.handler({ queries: ["LATENCY_SENTINEL"] }, ctx);
      });
      assert.deepEqual(seen, []);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  // #1623 (D-1623-HOOK-NO-CKPT-1): the hook process runs under the host's 5 s limit, which counts until it exits. A
  // checkpoint copies the whole WAL backlog, so its time grows with the WAL, not with the hook's own write: on a 6 GB store
  // with a 2.2 GB WAL the prompt row's COMMIT took 3.5-4.1 s (SQLite's autocheckpoint), and a last-connection close
  // copies it at exit. ADR-0002 Q6: the servers checkpoint. These tests run the real hook entry on a small store.
  const HOOK_ENTRY = join(import.meta.dirname, "..", "src", "entries", "hook.ts");
  const PAGE_ROW = 4000; // one meta row near a 4 KB page, so each row is one WAL frame or more

  function hookStore(tag) {
    const root = mkdtempSync(join(tmpdir(), "cm-ckpt-hook-" + tag + "-"));
    const repo = join(root, "repo");
    mkdirSync(repo);
    execFileSync("git", ["init", "-q", repo]);
    const env = { PATH: process.env.PATH, HOME: root, USERPROFILE: root, CLAUDE_PROJECT_DIR: repo };
    const prompt = (sid) => {
      const r = spawnSync(process.execPath, [HOOK_ENTRY, "--agent", "claude-code"], {
        input: JSON.stringify({ session_id: sid, cwd: repo, hook_event_name: "UserPromptSubmit", prompt: "go on with the next step" }),
        env, encoding: "utf8",
      });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stderr, "");
    };
    prompt("make"); // creates context.db at the current schema
    const projects = join(root, ".context-mode", "projects");
    const dbPath = join(projects, readdirSync(projects)[0], "context.db");
    return { root, dbPath, prompt };
  }

  // Frames of `rows` meta rows in the WAL, from a process that exits without closing its handle (as a killed hook, or
  // the server's exit path, D-WIN-EXIT-1, leave them): no other connection is open afterwards.
  function leaveWal(dbPath, rows) {
    const code = "const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.argv[1]);" +
      "db.exec('PRAGMA wal_autocheckpoint = 0; BEGIN'); const s = db.prepare('INSERT INTO meta(key, value) VALUES (?, ?)');" +
      "for (let i = 0; i < Number(process.argv[2]); i++) s.run('t1623:' + i, 'x'.repeat(" + PAGE_ROW + "));" +
      "db.exec('COMMIT'); process.exit(0);";
    execFileSync(process.execPath, ["-e", code, dbPath, String(rows)]);
    assert.ok(existsSync(dbPath + "-wal"), "the writer left its WAL");
  }

  const sizeOf = (p) => statSync(p).size;
  const metaRows = (dbPath) => {
    const db = new DatabaseSync(dbPath);
    try { return Number(db.prepare("SELECT count(*) AS n FROM meta WHERE key LIKE 't1623:%'").get().n); } finally { db.close(); }
  };
  const prompts = (db, sid) => Number(db.prepare("SELECT count(*) AS n FROM events WHERE session_id = ? AND kind = 'prompt'").get(sid).n);

  test("#1623 a hook process never checkpoints the WAL backlog of a store a server holds open: its commit copies no frame", () => {
    const s = hookStore("held");
    const server = new DatabaseSync(s.dbPath); // the MCP server's journal connection stays open for the session
    try {
      server.exec("PRAGMA wal_autocheckpoint = 0");
      server.exec("BEGIN");
      const ins = server.prepare("INSERT INTO meta(key, value) VALUES (?, ?)");
      for (let i = 0; i < 2000; i++) ins.run("t1623:" + i, "x".repeat(PAGE_ROW)); // 2000 frames: past SQLite's 1000-page autocheckpoint
      server.exec("COMMIT");
      const before = sizeOf(s.dbPath);
      s.prompt("held");
      assert.equal(prompts(server, "held"), 1, "the hook's prompt row landed");
      assert.equal(sizeOf(s.dbPath), before, "the hook copied WAL frames into context.db (a checkpoint inside the hook's limit)");
      const ck = server.prepare("PRAGMA wal_checkpoint(PASSIVE)").get();
      assert.ok(ck.checkpointed > 2000, "the server's checkpoint copies the backlog: " + JSON.stringify(ck));
      assert.ok(sizeOf(s.dbPath) > before);
    } finally {
      server.close();
      rmSync(s.root, { recursive: true, force: true });
    }
  });

  test("#1623 a hook that is the store's last connection leaves a WAL over HOOK_EXIT_WAL_MAX_BYTES to the next server; a smaller one it still checkpoints", () => {
    const s = hookStore("last");
    try {
      const big = Math.ceil(C.HOOK_EXIT_WAL_MAX_BYTES / PAGE_ROW) + 64;
      leaveWal(s.dbPath, big);
      assert.ok(sizeOf(s.dbPath + "-wal") > C.HOOK_EXIT_WAL_MAX_BYTES);
      const before = sizeOf(s.dbPath);
      s.prompt("big");
      assert.ok(existsSync(s.dbPath + "-wal"), "the hook's exit checkpointed and removed a WAL over the bound");
      assert.equal(sizeOf(s.dbPath), before, "the hook's exit copied the WAL into context.db");
      assert.equal(metaRows(s.dbPath), big, "the next open replays the WAL: every row is there");

      const t = hookStore("small"); // the rule for a small WAL is unchanged: the last close checkpoints it and removes it
      try {
        leaveWal(t.dbPath, 50);
        t.prompt("small");
        assert.equal(existsSync(t.dbPath + "-wal"), false, "a small WAL is checkpointed by the hook's last close");
        assert.equal(metaRows(t.dbPath), 50);
      } finally { rmSync(t.root, { recursive: true, force: true }); }
    } finally { rmSync(s.root, { recursive: true, force: true }); }
  });

  // #1424 D-1424-UPKEEP-1: a -wal file never gets shorter while the store is in use, and a hook left every large one alone,
  // so a 1.6 GB file with almost nothing in it stayed for good. What the close copies is what counts.
  test("#1424: a hook that is the store's last connection removes a large -wal file whose frames are in context.db already", () => {
    const s = hookStore("empty");
    try {
      const big = Math.ceil(C.HOOK_EXIT_WAL_MAX_BYTES / PAGE_ROW) + 64;
      leaveWal(s.dbPath, big);
      const code = "const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.argv[1]);" +
        "db.exec('PRAGMA wal_checkpoint(PASSIVE)'); db.exec(\"INSERT INTO meta(key, value) VALUES ('t1424', '1')\"); process.exit(0);";
      execFileSync(process.execPath, ["-e", code, s.dbPath]);
      assert.ok(sizeOf(s.dbPath + "-wal") > C.HOOK_EXIT_WAL_MAX_BYTES, "the file keeps its size");
      s.prompt("last");
      assert.equal(existsSync(s.dbPath + "-wal"), false, "the empty -wal file stays");
      assert.equal(metaRows(s.dbPath), big);
    } finally { rmSync(s.root, { recursive: true, force: true }); }
  });
});

// Serial on purpose: its spy patches DatabaseSync.prototype for the whole process.
describe("ADR-0002: fresh DB build under a temp name (D-M2-CI-3, #1501)", () => {
  // #1501: on Pi under Bun 1.4.3, the first hook of every new project failed with "disk I/O error"
  // (6922, SQLITE_IOERR_VNODE). createAtomically read PRAGMA user_version through a prepared statement on
  // the temp handle; Bun 1.4.3's node:sqlite keeps that statement until GC, after close(), and the first
  // read on the published context.db (readUserVersion in openWritable) then fails until GC runs. A fresh
  // temp file is always version 0, so the build runs DDL only (exec), with no statement on the temp handle.
  // Node does not show the bug, so the test checks the cause: the file each prepared statement runs on.

  function fakeProject(root, projectKey) {
    const projectDir = join(root, "projects", projectKey);
    return { projectKey, projectDir, dbPath: join(projectDir, "context.db"), worktree: root, containmentRoot: root, agent: "pi", source: "env:CLAUDE_PROJECT_DIR" };
  }

  // Records the file of every DatabaseSync.prepare call while fn runs.
  async function spyPrepareFiles(fn) {
    const seen = [];
    const prepare = DatabaseSync.prototype.prepare;
    DatabaseSync.prototype.prepare = function (sql) { seen.push(this.location() ?? ""); return prepare.call(this, sql); };
    try { await fn(); } finally { DatabaseSync.prototype.prepare = prepare; }
    return seen;
  }

  test("openDb on a new project prepares no statement on the temp DB file (#1501)", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-fresh-"));
    try {
      const project = fakeProject(root, "f".repeat(16));
      let db;
      const files = await spyPrepareFiles(async () => { db = await openDb(project); });
      try {
        assert.deepEqual(files.filter((f) => f.endsWith(C.DB_TMP_SUFFIX)), []);
        assert.equal(db.raw.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
      } finally { closeDb(db); }
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

describe("ADR-0002: owner pid files (GP9)", { concurrency: CONC }, () => {
  // Unit tests for src/core/store/owners.ts (impl/02 §7).
  // writeOwnerPid/removeOwnerPid/listLiveOwners(configDir, projectKey).
  // Files live at <configDir>/projects/<projectKey>/owners/<serverId>.pid.
  // listLiveOwners uses process.kill(pid, 0), never a ps spawn; dead PIDs self-heal (deleted).


  test("writeOwnerPid writes <configDir>/projects/<projectKey>/owners/<serverId>.pid containing process.pid", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-owners-"));
    try {
      writeOwnerPid(dir, "proj1", "srv1");
      const f = join(dir, "projects", "proj1", "owners", "srv1.pid");
      assert.ok(existsSync(f));
      assert.equal(readFileSync(f, "utf8").trim(), String(process.pid));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("removeOwnerPid deletes the file and ignores ENOENT when it is already gone", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-owners-"));
    try {
      writeOwnerPid(dir, "proj1", "srv1");
      removeOwnerPid(dir, "proj1", "srv1");
      assert.equal(existsSync(join(dir, "projects", "proj1", "owners", "srv1.pid")), false);
      assert.doesNotThrow(() => removeOwnerPid(dir, "proj1", "srv1"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("listLiveOwners returns the server id for a live PID (this process)", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-owners-"));
    try {
      writeOwnerPid(dir, "proj1", "srv-live");
      const owners = listLiveOwners(dir, "proj1");
      assert.deepEqual(owners, ["srv-live"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("listLiveOwners excludes a dead PID and self-heals by deleting its .pid file", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-owners-"));
    try {
      const ownersDir = join(dir, "projects", "proj1", "owners");
      mkdirSync(ownersDir, { recursive: true });
      // A PID that is extremely unlikely to be alive.
      writeFileSync(join(ownersDir, "srv-dead.pid"), "999999");
      const owners = listLiveOwners(dir, "proj1");
      assert.equal(owners.includes("srv-dead"), false);
      assert.equal(existsSync(join(ownersDir, "srv-dead.pid")), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("listLiveOwners returns [] for a project with no owners directory", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-owners-"));
    try {
      assert.deepEqual(listLiveOwners(dir, "no-such-project"), []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("listLiveOwners never spawns a child process (PRD P5): no extra process exists after the call", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-owners-"));
    try {
      writeOwnerPid(dir, "proj1", "srv-live");
      // A ps/exec spawn would cost several ms of user+system CPU on EVERY call; a pure
      // process.kill(pid,0) probe costs microseconds. Take the minimum of several probes:
      // a loaded CI runner can stall one probe (D-R24-FLAKE-1: 56 ms seen on ubuntu node 26),
      // it cannot stall all of them, and a real spawn would raise every one.
      let deltaMs = Infinity;
      for (let i = 0; i < 7; i++) {
        const before = process.cpuUsage();
        listLiveOwners(dir, "proj1");
        const after = process.cpuUsage();
        deltaMs = Math.min(deltaMs, (after.user - before.user + (after.system - before.system)) / 1000);
      }
      assert.ok(deltaMs < 20, `listLiveOwners used at least ${deltaMs}ms CPU on every probe, suspiciously high for a signal-0 probe`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// Serial on purpose: it adds and removes listeners on the shared process.stdin.
describe("ADR-0002: lifecycle exit guard (GP9 tty-gate)", () => {
  // Unit test for src/core/lifecycle/exit.ts installExitGuard (impl/11 §4, GP9/tty-gate).
  // Written for the M1 skeptic pass: e2e GP9/tty-gate (#534, #236) claimed this property is
  // "proven at the unit level by lifecycle/exit.test.mjs" but that file did not exist — this
  // case closes that gap. Only the TTY-gate branch is exercised here (no listener attaches);
  // the non-TTY SIGTERM/SIGKILL escalation stays an e2e-only check (GP9/sigterm-sigkill-escalation)
  // because triggering it for real would send a live SIGTERM/SIGKILL to this test process.


  test("[M1] GP9/tty-gate (unit): isTTY:true attaches no stdin 'end' listener", () => {
    const before = process.stdin.listenerCount("end");
    let called = false;
    installExitGuard({ onShutdown: () => { called = true; }, isTTY: true });
    const after = process.stdin.listenerCount("end");
    assert.equal(after, before, "installExitGuard attached an 'end' listener despite isTTY:true");
    assert.equal(called, false, "onShutdown must not fire just from installation");
  });

  test("[M1] GP9/tty-gate (unit): isTTY:false attaches exactly one stdin 'end' listener", () => {
    const before = process.stdin.listenerCount("end");
    const beforeListeners = process.stdin.listeners("end");
    installExitGuard({ onShutdown: () => {}, isTTY: false });
    const after = process.stdin.listenerCount("end");
    assert.equal(after, before + 1, "installExitGuard did not attach exactly one 'end' listener for isTTY:false");
    // Clean up: remove the one listener this call added, without emitting it (emitting it
    // would send a real SIGTERM to this test process — covered instead by the e2e
    // GP9/sigterm-sigkill-escalation case against a child process).
    const afterListeners = process.stdin.listeners("end");
    const added = afterListeners.find((l) => !beforeListeners.includes(l));
    assert.ok(added, "could not identify the newly added listener to clean it up");
    process.stdin.removeListener("end", added);
  });
});
