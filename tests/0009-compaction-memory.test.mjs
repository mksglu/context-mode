// ADR-0009 (compaction and memory), PRD-v2 section 11, GP6. One file per ADR area (ADR-0024); one describe per ADR section.
// Moved from tests/compaction/*, store/journal*, plugins/inprocess-journal, tools/resume, tools/search-decision. Names and assertions unchanged.
import { after, before, describe, test } from "node:test";
import { CONC } from "./_lib/concurrency.mjs";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeDb, openDb } from "../src/core/store/db.ts";
import { appendEvent, canonicalKey } from "../src/core/journal/append.ts";
import { readEventBySeq, readRecallRows, readSessionEvents, readStateRows } from "../src/core/journal/read.ts";
import { buildCandidates } from "../src/core/compaction/candidates.ts";
import { DECAY_X1000, MAX_CANDIDATES, OUTPUT_CAP, POINTER_MIN, RECALL_BUDGET_BYTES, RECALL_CLOSE_TAG, RECALL_MIN_SCORE, RECALL_OPEN_TAG, RESUME_CAP, RESUME_EMPTY_LINE, RESUME_NO_ROW_LINE, RESUME_NO_SESSION_LINE, RESUME_UNKNOWN_FIELD_LINE, STATE_BUDGET, WEIGHT } from "../src/core/contracts/constants.ts";
import * as C from "../src/core/contracts/constants.ts";
import { cleanupProject } from "../src/core/store/cleanup.ts";
import { scoreCandidate } from "../src/core/compaction/score.ts";
import { renderState } from "../src/core/compaction/render.ts";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import * as opencodePlugin from "../src/entries/opencode.ts";
import piExtension from "../src/entries/pi.ts";
import { ctxResume } from "../src/core/tools/resume.ts";
import { pickRecall, recallLine } from "../src/core/compaction/recall.ts";
import { ctxSearch } from "../src/core/tools/search.ts";
import { ctxIndex } from "../src/core/tools/index.ts";
import { ftsInsert, insertUnits, queryUnits } from "../src/core/store/fts.ts";
import { indexText } from "../src/core/index/text.ts";
import { createHash } from "node:crypto";
import { getAdapter } from "../src/adapters/table.ts";
import { pairMs, spin } from "./_lib/timing.mjs";

describe("ADR-0009 section 1: journal, ported v1 session-journal cases", { concurrency: CONC }, () => {
  // [W1-session-journal] Ported from tests/session/{extract-git-commit,parse-git-invocation}.test.ts.
  // v1 had `git` / `git_commit` / `cwd` event types. v2 keeps one closed set of journal kinds
  // (ADR-0009 §1, schema CHECK on events.kind): git runs are plain `cmd` rows with key = tool + canonical
  // command, so the commit message and `-C <dir>` text stay in the key. Claude Code restores git status
  // itself after compaction (ADR-0009 §0 context), so no git-specific kind exists. See DEVIATIONS D-M7-CLN-2.


  async function freshDb() {
    const root = mkdtempSync(join(tmpdir(), "cm-journal-ported-"));
    const key = "g".repeat(16);
    const project = {
      projectKey: key, projectDir: join(root, "projects", key), dbPath: join(root, "projects", key, "context.db"),
      worktree: root, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR",
    };
    return { db: await openDb(project), root };
  }

  function cmdRow(command, overrides) {
    return {
      session_id: "s1", worktree: "/w", agent: "claude-code", kind: "cmd", tool: "Bash",
      key: canonicalKey("Bash", command), path: null, ok: 1, exit_code: null, bytes: 0, body: "", turn: 1,
      sandbox_bytes: 0, returned_bytes: 0, ...overrides,
    };
  }

  test("[W1-session-journal] git commit message survives in the cmd key (extract-git-commit)", () => {
    assert.equal(canonicalKey("Bash", `git commit -m "feat: x"`), `Bash:git commit -m "feat: x"`);
    assert.equal(canonicalKey("Bash", `git commit -m 'single quoted'`), `Bash:git commit -m 'single quoted'`);
    assert.equal(canonicalKey("Bash", `git commit -am "stage+commit"`), `Bash:git commit -am "stage+commit"`);
    assert.equal(canonicalKey("Bash", `git commit --message=longform`), `Bash:git commit --message=longform`);
    assert.equal(canonicalKey("Bash", `git commit -m "fix: navbar — handle long URLs"`), `Bash:git commit -m "fix: navbar — handle long URLs"`);
    assert.equal(canonicalKey("Bash", `GIT_AUTHOR_DATE=now git commit -m "with env"`), `Bash:GIT_AUTHOR_DATE=now git commit -m "with env"`);
  });

  test("[W1-session-journal] whitespace in a commit message is kept, outside quotes is folded", () => {
    assert.equal(canonicalKey("Bash", `git   commit  -m "a   b"`), `Bash:git commit -m "a   b"`);
  });

  test("[W1-session-journal] -C / --directory forms stay verbatim in the key (parse-git-invocation)", () => {
    for (const c of ["git -C ~/repos/myrepo status", "git --directory=/abs/x log", "git --directory /abs/x log",
      "git -C ~ status", "git -C ~someoneelse/foo status", "git -C relative/path status", "git --directory=~/abs status"]) {
      assert.equal(canonicalKey("Bash", c), "Bash:" + c);
    }
  });

  test("[W1-session-journal] a git commit is stored as a cmd row, not a git_commit row", async () => {
    const { db, root } = await freshDb();
    try {
      appendEvent(db, cmdRow(`git -C ~/repos commit -m "feat: x"`));
      appendEvent(db, cmdRow(`git push origin main`));
      const rows = readSessionEvents(db, "s1");
      assert.deepEqual(rows.map((r) => r.kind), ["cmd", "cmd"]);
      assert.equal(rows[0].key, `Bash:git -C ~/repos commit -m "feat: x"`);
      assert.deepEqual(readSessionEvents(db, "s1", "cmd").length, 2);
    } finally {
      closeDb(db);
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("[W1-session-journal] the closed kind set rejects v1 git / git_commit / cwd / rule kinds", async () => {
    const { db, root } = await freshDb();
    try {
      for (const kind of ["git", "git_commit", "cwd", "rule", "intent", "role"]) {
        assert.throws(() => appendEvent(db, cmdRow("git status", { kind })), undefined, kind);
      }
      assert.equal(readSessionEvents(db, "s1").length, 0);
    } finally {
      closeDb(db);
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("ADR-0009 section 1: journal write and read", { concurrency: CONC }, () => {
  // Unit tests for src/core/journal/append.ts and read.ts (impl/02 §10-11, DEVIATIONS D-M1-1).
  // appendEvent(db, row: NewJournalRow): number (seq). readSessionEvents(db, sessionId, kind?): JournalRow[].
  // readEventBySeq(db, seq): JournalRow | null. Empty/unknown session_id -> [] (never "latest session" fallback, F4).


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

  async function freshDb(key) {
    const root = mkdtempSync(join(tmpdir(), "cm-journal-"));
    const project = fakeProject(root, key);
    const db = await openDb(project);
    return { db, root };
  }

  function baseRow(overrides) {
    return {
      session_id: "s1",
      worktree: "/w",
      agent: "claude-code",
      kind: "cmd",
      tool: null,
      key: null,
      path: null,
      ok: 1,
      exit_code: 0,
      bytes: 10,
      body: "hello",
      turn: 1,
      sandbox_bytes: 10,
      returned_bytes: 10,
      ...overrides,
    };
  }

  test("appendEvent inserts a row and returns its seq", async () => {
    const { db, root } = await freshDb("a".repeat(16));
    try {
      const seq1 = appendEvent(db, baseRow({}));
      const seq2 = appendEvent(db, baseRow({}));
      assert.equal(typeof seq1, "number");
      assert.ok(seq2 > seq1);
    } finally {
      closeDb(db);
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("appendEvent computes ts/created_at inside the write, not from caller input", async () => {
    const { db, root } = await freshDb("b".repeat(16));
    try {
      const before = Date.now();
      const seq = appendEvent(db, baseRow({}));
      const after = Date.now();
      const row = readEventBySeq(db, seq);
      assert.ok(row.created_at >= before && row.created_at <= after);
    } finally {
      closeDb(db);
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("readSessionEvents returns rows for the session in seq order", async () => {
    const { db, root } = await freshDb("c".repeat(16));
    try {
      appendEvent(db, baseRow({ session_id: "s1", body: "first" }));
      appendEvent(db, baseRow({ session_id: "s2", body: "other-session" }));
      appendEvent(db, baseRow({ session_id: "s1", body: "second" }));
      const rows = readSessionEvents(db, "s1");
      assert.equal(rows.length, 2);
      assert.equal(rows[0].body, "first");
      assert.equal(rows[1].body, "second");
    } finally {
      closeDb(db);
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("readSessionEvents filters by kind when the optional third arg is passed (D-M1-1)", async () => {
    const { db, root } = await freshDb("d".repeat(16));
    try {
      appendEvent(db, baseRow({ session_id: "s1", kind: "cmd" }));
      appendEvent(db, baseRow({ session_id: "s1", kind: "toolerr" }));
      const rows = readSessionEvents(db, "s1", "toolerr");
      assert.equal(rows.length, 1);
      assert.equal(rows[0].kind, "toolerr");
    } finally {
      closeDb(db);
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("readSessionEvents returns [] for an empty session_id", async () => {
    const { db, root } = await freshDb("e".repeat(16));
    try {
      appendEvent(db, baseRow({ session_id: "s1" }));
      assert.deepEqual(readSessionEvents(db, ""), []);
    } finally {
      closeDb(db);
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("readSessionEvents returns [] for an unknown session_id, never falling back to the latest session (F4, PR #398)", async () => {
    const { db, root } = await freshDb("f".repeat(16));
    try {
      appendEvent(db, baseRow({ session_id: "s1" }));
      assert.deepEqual(readSessionEvents(db, "unknown-session"), []);
    } finally {
      closeDb(db);
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("readEventBySeq returns the whole row for an existing seq (primary-key read)", async () => {
    const { db, root } = await freshDb("1".repeat(16));
    try {
      const seq = appendEvent(db, baseRow({ body: "payload" }));
      const row = readEventBySeq(db, seq);
      assert.equal(row.seq, seq);
      assert.equal(row.body, "payload");
    } finally {
      closeDb(db);
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("readEventBySeq returns null for a missing seq, never throws", async () => {
    const { db, root } = await freshDb("2".repeat(16));
    try {
      assert.equal(readEventBySeq(db, 999999), null);
    } finally {
      closeDb(db);
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("appendEvent propagates withWrite errors unchanged (no retry, no swallow)", async () => {
    const { db, root } = await freshDb("3".repeat(16));
    try {
      assert.throws(() => appendEvent(db, baseRow({ kind: "not-a-real-kind" })));
    } finally {
      closeDb(db);
      rmSync(root, { recursive: true, force: true });
    }
  });

  // ADR-0009 §1, DEVIATIONS D-M2-2: key = tool + canonical command, quote-aware whitespace fold.
  test("canonicalKey folds whitespace outside quotes only and prefixes the tool", () => {
    assert.equal(canonicalKey("ctx_execute", "  ls   -la\t\n /tmp  "), "ctx_execute:ls -la /tmp");
    assert.equal(canonicalKey("ctx_execute", "echo 'a   b'   \"c\t d\""), "ctx_execute:echo 'a   b' \"c\t d\"");
    assert.equal(canonicalKey("ctx_execute", "echo a\\   b"), "ctx_execute:echo a\\  b"); // escaped space kept
    assert.equal(canonicalKey("ctx_execute", "echo \"x \\\"  y\"   z"), "ctx_execute:echo \"x \\\"  y\" z");
    assert.equal(canonicalKey("ctx_execute", "echo 'open   quote"), "ctx_execute:echo 'open   quote");
    assert.equal(canonicalKey("ctx_batch", ""), "ctx_batch:");
    assert.equal(canonicalKey("ctx_execute", "ls -la"), canonicalKey("ctx_execute", "ls\t-la "));
  });
});

describe("ADR-0009 section 2: candidates", { concurrency: CONC }, () => {
  // [M4] Unit tests for src/core/compaction/candidates.ts (ADR-0009 §2, impl/00 §5.4 step 3).
  // Candidate sections: last request (pinned), open errors, changed files, earlier requests,
  // indexed sources. Each section capped at MAX_CANDIDATES (85). decision rows never a candidate.

  function row(partial) {
    return {
      seq: 1, session_id: "s1", worktree: "/w", agent: "claude-code",
      kind: "prompt", tool: null, key: null, path: null, ok: 1, exit_code: null,
      bytes: 0, body: "", turn: 1,
      ...partial,
    };
  }

  test("[M4] candidates/last-request-always-pinned", () => {
    const rows = [
      row({ seq: 1, kind: "prompt", turn: 1, body: "first" }),
      row({ seq: 5, kind: "prompt", turn: 3, body: "latest" }),
    ];
    const out = buildCandidates(rows, "s1");
    assert.equal(out.lastRequest.seq, 5);
    assert.equal(out.lastRequest.pinned, true);
  });

  test("[M4] candidates/open-error-resolved-structurally-by-later-success", () => {
    const rows = [
      row({ seq: 2, kind: "cmd", key: "cmd:npm test", ok: 0, turn: 1 }),
      row({ seq: 4, kind: "cmd", key: "cmd:npm test", ok: 1, turn: 2 }),
    ];
    const out = buildCandidates(rows, "s1");
    assert.deepStrictEqual(out.openErrors, []);
  });

  test("[M4] candidates/open-error-newer-failure-after-success-stays-open", () => {
    const rows = [
      row({ seq: 2, kind: "cmd", key: "cmd:npm test", ok: 1, turn: 1 }),
      row({ seq: 4, kind: "cmd", key: "cmd:npm test", ok: 0, turn: 2 }),
    ];
    const out = buildCandidates(rows, "s1");
    assert.equal(out.openErrors.length, 1);
    assert.equal(out.openErrors[0].seq, 4);
  });

  test("[M4] candidates/changed-files-last-write-wins-with-edit-count", () => {
    const rows = [
      row({ seq: 1, kind: "edit", path: "a.ts", ok: 1, turn: 1 }),
      row({ seq: 3, kind: "edit", path: "a.ts", ok: 1, turn: 2 }),
    ];
    const out = buildCandidates(rows, "s1");
    assert.equal(out.changedFiles.length, 1);
    assert.equal(out.changedFiles[0].seq, 3);
    assert.equal(out.changedFiles[0].editCount, 2);
  });

  test("[M4] candidates/empty-session-id-injects-nothing", () => {
    const rows = [row({ seq: 1, kind: "prompt", session_id: "" })];
    const out = buildCandidates(rows, "");
    assert.deepStrictEqual(out.lastRequest, null);
    assert.deepStrictEqual(out.earlierRequests, []);
  });

  // DECISIONS-r11 (A) supersedes DECISIONS-r6 D3 (DEVIATIONS D-FU-CMP-PUSH-1): decision rows are the
  // "decisions" section, one candidate per key, the latest row wins, never in another section.
  test("[M7] candidates/decision-rows-are-the-decisions-section-latest-per-key", () => {
    const rows = [
      row({ seq: 1, kind: "decision", key: "Q", body: "A: yes" }),
      row({ seq: 2, kind: "prompt", body: "hi" }),
      row({ seq: 3, kind: "decision", key: "Q", body: "A: no\nref: #1" }),
      row({ seq: 4, kind: "decision", key: "R", body: "Q: R? → A: later" }),
    ];
    const out = buildCandidates(rows, "s1");
    assert.deepEqual(out.decisions.map((c) => [c.seq, c.text, c.repeatCount, c.query]),
      [[3, "decided #3: A: no", 2, "Q"], [4, "decided #4: Q: R? → A: later", 1, "R"]]);
    const others = [
      out.lastRequest?.seq,
      ...out.openErrors.map((r) => r.seq),
      ...out.changedFiles.map((r) => r.seq),
      ...out.earlierRequests.map((r) => r.seq),
      ...out.indexedSources.map((r) => r.seq),
    ];
    assert.ok(!others.includes(1) && !others.includes(3) && !others.includes(4));
  });

  test("[M4] candidates/body-with-leading-blank-lines-uses-first-line-with-text (#1400)", () => {
    const rows = [
      row({ seq: 1, kind: "prompt", turn: 1, body: "\r\n\r\nfirst ask\nmore" }),
      row({ seq: 2, kind: "decision", key: "Q", body: "\n\nA: yes\nref: #1" }),
      row({ seq: 3, kind: "prompt", turn: 2, body: "\n\nrun the tests" }),
    ];
    const out = buildCandidates(rows, "s1");
    assert.equal(out.lastRequest.text, "now: run the tests");
    assert.deepEqual(out.earlierRequests.map((c) => c.text), ["asked #1: first ask"]);
    assert.deepEqual(out.decisions.map((c) => c.text), ["decided #2: A: yes"]);
  });

  test("[M4] candidates/section-capped-at-85", () => {
    const rows = [];
    for (let i = 0; i < 200; i++) {
      rows.push(row({ seq: i + 1, kind: "edit", path: `f${i}.ts`, ok: 1, turn: 1 }));
    }
    const out = buildCandidates(rows, "s1");
    assert.ok(out.changedFiles.length <= MAX_CANDIDATES);
  });

  test("[M4] candidates/other-session-rows-excluded", () => {
    const rows = [
      row({ seq: 1, session_id: "s1", kind: "prompt", body: "mine" }),
      row({ seq: 2, session_id: "s2", kind: "prompt", body: "other" }),
    ];
    const out = buildCandidates(rows, "s1");
    assert.equal(out.lastRequest.seq, 1);
  });
});

describe("ADR-0009 section 3: score", { concurrency: CONC }, () => {
  // [M4] Unit tests for src/core/compaction/score.ts (ADR-0009 §3, impl/00 §5.4 step 3).
  // score = Math.round(WEIGHT[section] * DECAY_X1000[age] * (1 + floor(log2(repeatCount))) / 1000), integers only
  // (DECISIONS-r9 M7: one Math.round at the end; DEVIATIONS D-M4-S1-5).

  test("[M4] score/age-zero-full-decay-no-repeat", () => {
    const s = scoreCandidate({ section: "prompt", currentTurn: 5, itemTurn: 5, repeatCount: 1 });
    const expected = Math.round((WEIGHT.prompt * DECAY_X1000[0]) / 1000);
    assert.equal(s, expected);
  });

  test("[M4] score/half-life-four-turns-matches-decay-table", () => {
    const s = scoreCandidate({ section: "toolerr", currentTurn: 9, itemTurn: 5, repeatCount: 1 });
    const expected = Math.round((WEIGHT.toolerr * DECAY_X1000[4]) / 1000);
    assert.equal(s, expected);
  });

  test("[M4] score/repeat-bonus-is-1-plus-floor-log2", () => {
    const s1 = scoreCandidate({ section: "edit", currentTurn: 1, itemTurn: 1, repeatCount: 1 });
    const s4 = scoreCandidate({ section: "edit", currentTurn: 1, itemTurn: 1, repeatCount: 4 });
    // repeatCount=1 -> bonus 1; repeatCount=4 -> bonus 1+floor(log2(4))=3
    assert.equal(s4, s1 * 3);
  });

  test("[M4] score/result-is-always-an-integer", () => {
    const s = scoreCandidate({ section: "index", currentTurn: 11, itemTurn: 3, repeatCount: 5 });
    assert.equal(Number.isInteger(s), true);
  });

  test("[M4] score/weight-ordering-toolerr-gt-prompt-gt-edit-gt-index", () => {
    const args = { currentTurn: 1, itemTurn: 1, repeatCount: 1 };
    const toolerr = scoreCandidate({ section: "toolerr", ...args });
    const prompt = scoreCandidate({ section: "prompt", ...args });
    const edit = scoreCandidate({ section: "edit", ...args });
    const index = scoreCandidate({ section: "index", ...args });
    assert.ok(toolerr > prompt && prompt > edit && edit > index);
  });

  // DECISIONS-r11 (A) supersedes DECISIONS-r6 D3 (DEVIATIONS D-FU-CMP-PUSH-1): a decision row is scored,
  // under an open error and over a prompt; a row kind with no weight (cost) is still rejected.
  test("[M7] score/decision-section-scored-between-toolerr-and-prompt", () => {
    const args = { currentTurn: 1, itemTurn: 1, repeatCount: 1 };
    const toolerr = scoreCandidate({ section: "toolerr", ...args });
    const decision = scoreCandidate({ section: "decision", ...args });
    const prompt = scoreCandidate({ section: "prompt", ...args });
    assert.ok(toolerr > decision && decision > prompt, [toolerr, decision, prompt].join(" "));
    assert.throws(() => scoreCandidate({ section: "cost", ...args }));
  });
});

describe("ADR-0009 section 5: render", { concurrency: CONC }, () => {
  // [M4] Unit tests for src/core/compaction/render.ts (ADR-0009 §4-§5, impl/06 §3, impl/00 §4
  // renderState(rows, turn), DECISIONS-r6 D1, DECISIONS-r9 M4/M8/M10-M13/M25, DEVIATIONS D-M4-arch-2).

  const OPEN = (sid, upto) => `<context_mode_state session="${sid}" upto="${upto}">`;
  const CLOSE = "</context_mode_state>";
  const bytes = (s) => Buffer.byteLength(s, "utf8");

  function row(partial) {
    return {
      seq: 1, session_id: "s1", worktree: "/w", agent: "claude-code",
      kind: "prompt", tool: null, key: null, path: null, ok: 1, exit_code: null,
      bytes: 0, body: "", turn: 1, sandbox_bytes: 0, returned_bytes: 0, created_at: 0, accessed_at: 0,
      ...partial,
    };
  }

  function bigJournal(n) {
    const rows = [];
    for (let i = 1; i <= n; i++) {
      const turn = Math.floor(i / 10);
      const m = i % 5;
      if (m === 0) rows.push(row({ seq: i, kind: "prompt", body: `request number ${i}\nsecond line`, turn }));
      else if (m === 1) rows.push(row({ seq: i, kind: "edit", tool: "Edit", path: `src/f${i % 300}.ts`, turn }));
      else if (m === 2) rows.push(row({ seq: i, kind: "cmd", tool: "Bash", key: `Bash:npm test ${i % 40}`, ok: i % 3 === 0 ? 0 : 1, turn }));
      else if (m === 3) rows.push(row({ seq: i, kind: "toolerr", tool: "Read", key: `Read:{"file_path":"x${i % 50}"}`, ok: 0, turn }));
      else rows.push(row({ seq: i, kind: "index", tool: "ctx_index", key: `doc-${i % 120}`, path: `doc-${i % 120}`, turn }));
    }
    return rows;
  }

  test("[M4] render/no-candidates-is-wrapper-and-empty-more-line", () => {
    assert.equal(
      renderState([], 0),
      `${OPEN("", 0)}\nmore: ctx_search(queries:[], scope:"session")\n${CLOSE}`,
    );
  });

  test("[M4] render/10000-row-journal-fits-state-budget", () => {
    const out = renderState(bigJournal(10000), 1000);
    assert.ok(bytes(out) <= STATE_BUDGET, `${bytes(out)} B`);
    assert.ok(out.startsWith(OPEN("s1", 10000) + "\n"));
    assert.ok(out.endsWith("\n" + CLOSE));
    assert.ok(out.split("\n")[1].startsWith("now: request number 10000"), "pinned last request is the first line");
  });

  test("[M4] render/same-rows-same-bytes", () => {
    const rows = bigJournal(3000);
    const a = renderState(rows, 300);
    for (let i = 0; i < 9; i++) assert.equal(renderState(rows, 300), a);
    assert.equal(renderState([...rows].reverse(), 300), a, "row order in the input does not change the bytes");
  });

  test("[M4] render/line-formats-section-order-and-seq-order", () => {
    const rows = [
      row({ seq: 1, kind: "prompt", body: "first ask\nmore text", turn: 1 }),
      row({ seq: 2, kind: "index", tool: "ctx_index", key: "docs-a", path: "docs-a", turn: 1 }),
      row({ seq: 3, kind: "edit", tool: "Edit", path: "b.ts", turn: 1 }),
      row({ seq: 4, kind: "edit", tool: "Edit", path: "a.ts", turn: 1 }),
      row({ seq: 5, kind: "edit", tool: "Edit", path: "b.ts", turn: 2 }),
      row({ seq: 6, kind: "cmd", tool: "Bash", key: "Bash:npm test", ok: 0, turn: 2 }),
      row({ seq: 7, kind: "prompt", body: "fix it\r\nnow", turn: 2 }),
    ];
    assert.equal(
      renderState(rows, 2),
      [
        OPEN("s1", 7),
        "now: fix it ",
        "error #6 Bash: Bash:npm test",
        "edited a.ts x1",
        "edited b.ts x2",
        "asked #1: first ask",
        "indexed docs-a",
        'more: ctx_search(queries:[], scope:"session")',
        CLOSE,
      ].join("\n"),
    );
  });

  test("[M4] render/item-over-pointer-min-becomes-pointer-line", () => {
    const body = "x".repeat(POINTER_MIN);
    const rows = [
      row({ seq: 1, kind: "prompt", body, turn: 1 }),
      row({ seq: 2, kind: "prompt", body: "short", turn: 1 }),
    ];
    const out = renderState(rows, 1);
    const textBytes = bytes("asked #1: " + body);
    assert.ok(out.includes(`\n#1 (${textBytes} B) ctx_resume(seq:1)\n`), out);
    assert.ok(!out.includes("xxxx"), "an oversize item is never cut, only pointed at");
  });

  test("[M4] render/pinned-oversize-last-request-is-a-pointer-too", () => {
    const body = "y".repeat(STATE_BUDGET * 4);
    const out = renderState([row({ seq: 9, kind: "prompt", body, turn: 1 })], 1);
    assert.equal(out.split("\n")[1], `#9 (${bytes("now: " + body)} B) ctx_resume(seq:9)`);
    assert.ok(bytes(out) <= STATE_BUDGET);
  });

  test("[M4] render/surrogate-pairs-never-split", () => {
    const emoji = "\u{1F600}".repeat(400);
    const rows = [
      row({ seq: 1, kind: "prompt", body: emoji.slice(0, 2 * 150), turn: 1 }),
      row({ seq: 2, kind: "index", tool: "ctx_index", key: emoji.slice(0, 2 * 100), turn: 1 }),
      row({ seq: 3, kind: "prompt", body: emoji, turn: 1 }),
    ];
    const out = renderState(rows, 1);
    assert.equal(Buffer.from(out, "utf8").toString("utf8"), out);
    assert.ok(!out.includes("�"));
    assert.ok(bytes(out) <= STATE_BUDGET);
  });

  test("[M4] render/foreign-session-rows-ignored", () => {
    const rows = [
      row({ seq: 1, session_id: "s2", kind: "edit", path: "theirs.ts" }),
      row({ seq: 2, session_id: "s1", kind: "edit", path: "mine.ts" }),
      row({ seq: 3, session_id: "s1", kind: "prompt", body: "go" }),
    ];
    const out = renderState(rows, 1);
    assert.ok(out.includes("edited mine.ts x1"));
    assert.ok(!out.includes("theirs.ts"));
  });

  test("[M4] render/error-fixed-later-not-listed", () => {
    const rows = [
      row({ seq: 1, kind: "cmd", tool: "Bash", key: "Bash:npm test", ok: 0 }),
      row({ seq: 2, kind: "cmd", tool: "Bash", key: "Bash:npm test", ok: 1 }),
      row({ seq: 3, kind: "prompt", body: "go" }),
    ];
    assert.ok(!renderState(rows, 1).includes("error #"));
  });

  // DECISIONS-r11 (A) supersedes DECISIONS-r6 D3 (DEVIATIONS D-FU-CMP-PUSH-1): the anchored block has a
  // decisions section, after edited files and before earlier requests.
  test("[M7] render/decision-rows-rendered-in-fixed-order", () => {
    const rows = [
      row({ seq: 1, kind: "decision", tool: "AskUserQuestion", key: "Q: deploy?", body: "Q: deploy? → A: Yes" }),
      row({ seq: 2, kind: "edit", tool: "Edit", path: "a.ts" }),
      row({ seq: 3, kind: "prompt", body: "first ask" }),
      row({ seq: 4, kind: "prompt", body: "go" }),
    ];
    assert.equal(renderState(rows, 1), [
      OPEN("s1", 4),
      "now: go",
      "edited a.ts x1",
      "decided #1: Q: deploy? → A: Yes",
      "asked #3: first ask",
      'more: ctx_search(queries:[], scope:"session")',
      CLOSE,
    ].join("\n"));
  });

  // ADR-0009 §4 "An item that does not fit is skipped, and smaller ones may still fit" (the D1
  // open-error miss is a budget skip): three open errors fill most of the budget, a fourth does not
  // fit and is skipped, and a smaller, lower-ratio line is still taken after it.
  test("[M4] render/budget-skip-not-stop-and-more-queries", () => {
    const rows = [];
    for (let i = 1; i <= 4; i++) {
      rows.push(row({ seq: i, kind: "toolerr", tool: "Read", key: `${i}-` + "k".repeat(530), ok: 0, turn: 500 }));
    }
    rows.push(row({ seq: 5, kind: "index", tool: "ctx_index", key: "s".repeat(190), turn: 0 }));
    rows.push(row({ seq: 6, kind: "edit", tool: "Edit", path: "p".repeat(600), turn: 0 }));
    rows.push(row({ seq: 7, kind: "edit", tool: "Edit", path: "q".repeat(600), turn: 0 }));
    const out = renderState(rows, 500);
    const lines = out.split("\n");
    assert.equal(lines.filter((l) => l.startsWith("error #")).length, 3, out);
    assert.ok(lines.includes("indexed " + "s".repeat(190)), "a smaller item after a skip is still taken");
    assert.ok(bytes(out) <= STATE_BUDGET, `${bytes(out)} B`);
    const more = lines[lines.length - 2];
    assert.ok(more.startsWith("more: ctx_search(queries:["), more);
    assert.ok(more.endsWith('], scope:"session")'), more);
  });

  test("[M4] render/more-queries-dedup-key-path-no-prompt-seq-ascending", () => {
    const rows = [];
    let seq = 0;
    // Long earlier prompts and long changed-file lines that cannot all fit.
    for (let i = 0; i < 40; i++) rows.push(row({ seq: ++seq, kind: "prompt", body: `ask ${i} ` + "a".repeat(300), turn: 0 }));
    for (let i = 0; i < 40; i++) rows.push(row({ seq: ++seq, kind: "edit", tool: "Edit", path: `dir/file-${i}.ts`, turn: 0 }));
    rows.push(row({ seq: ++seq, kind: "prompt", body: "last", turn: 9 }));
    const out = renderState(rows, 9);
    assert.ok(bytes(out) <= STATE_BUDGET, `${bytes(out)} B`);
    const lines = out.split("\n");
    const more = lines[lines.length - 2];
    const json = more.slice("more: ctx_search(queries:".length, more.length - ', scope:"session")'.length);
    const queries = JSON.parse(json);
    assert.equal(new Set(queries).size, queries.length, "dedup");
    for (const q of queries) assert.ok(q.startsWith("dir/file-"), `only paths, no prompt text: ${q}`);
    const order = queries.map((q) => Number(q.slice("dir/file-".length, q.length - ".ts".length)));
    assert.deepEqual(order, [...order].sort((a, b) => a - b), "seq ascending");
    for (const q of queries) assert.ok(!lines.includes(`edited ${q} x1`), "a query names only a dropped item");
  });

  test("[M4] render/no-clock-no-role", () => {
    const out = renderState(bigJournal(500), 50);
    for (const bad of ["user:", "assistant:", "directive", "T0", "Z\n"]) assert.ok(!out.includes(bad), bad);
  });
});

// Serial on purpose: it sets and restores process.env keys.
describe("ADR-0009 section 5: render, ported locale case", () => {
  // [W1-session-journal] Ported from tests/session/detect-locale-esm.test.ts.
  // v1 detected a locale (CONTEXT_MODE_LOCALE, AppleLocale, LANG) for Intl date formatting; LANG=C.UTF-8
  // crashed `new Intl.DateTimeFormat("C")` on Linux CI (fix 9cc6873c). v2 compaction output has no locale
  // use at all (ADR-0009 §4-§5: integers and fixed text only). The case that must hold: the block is
  // byte-identical under any locale env, and rendering never throws under POSIX locale values.

  function row(partial) {
    return {
      seq: 1, session_id: "s1", worktree: "/w", agent: "claude-code",
      kind: "prompt", tool: null, key: null, path: null, ok: 1, exit_code: null,
      bytes: 0, body: "", turn: 1, sandbox_bytes: 0, returned_bytes: 0, created_at: 1700000000000, accessed_at: 1700000000000,
      ...partial,
    };
  }

  const rows = [
    row({ seq: 1, kind: "prompt", body: "ilk istek", turn: 1 }),
    row({ seq: 2, kind: "edit", tool: "Edit", path: "src/a.ts", turn: 1 }),
    row({ seq: 3, kind: "cmd", tool: "Bash", key: "Bash:npm test", ok: 0, turn: 2 }),
    row({ seq: 4, kind: "prompt", body: "son istek", turn: 2 }),
  ];

  function renderUnder(env) {
    const saved = {};
    for (const k of Object.keys(env)) {
      saved[k] = process.env[k];
      if (env[k] === undefined) delete process.env[k];
      else process.env[k] = env[k];
    }
    try {
      return renderState(rows, 2);
    } finally {
      for (const k of Object.keys(saved)) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
      }
    }
  }

  test("[W1-session-journal] renderState output does not depend on locale env", () => {
    const base = renderUnder({ CONTEXT_MODE_LOCALE: undefined, LANG: undefined, LC_ALL: undefined });
    for (const env of [
      { CONTEXT_MODE_LOCALE: "tr-TR", LANG: undefined, LC_ALL: undefined },
      { CONTEXT_MODE_LOCALE: undefined, LANG: "C.UTF-8", LC_ALL: undefined },
      { CONTEXT_MODE_LOCALE: undefined, LANG: "POSIX", LC_ALL: "C" },
      { CONTEXT_MODE_LOCALE: undefined, LANG: "xx_XX.UTF-8", LC_ALL: undefined },
    ]) {
      assert.equal(renderUnder(env), base, JSON.stringify(env));
    }
    assert.ok(base.length > 0);
  });
});

// Serial on purpose: its before/after hooks set HOME and USERPROFILE for the whole process.
describe("ADR-0009 section 0: journal write path from the in-process entries (OpenCode, Pi)", () => {
  // tests/plugins/inprocess-journal.test.mjs
  // OPEN-ITEMS H6 (D-HF-INPROC-JOURNAL-1): a ctx_* call that the opencode plugin or the pi extension runs in process
  // must leave the same per-call journal row the MCP server writes (impl/00 §5.2 step 5, ADR-0009 §0), so ctx_stats
  // counts the saving on every host. Before the fix both in-process entries wrote no row and ctx_stats showed 0 B.


  let root, repo, oldHome, oldProject;
  before(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "cm-inproc-journal-")));
    repo = join(root, "repo");
    mkdirSync(repo);
    execFileSync("git", ["init", "-q", repo]);
    oldHome = process.env.HOME;
    oldProject = process.env.CLAUDE_PROJECT_DIR;
    process.env.HOME = root; process.env.USERPROFILE = root;
    delete process.env.CLAUDE_PROJECT_DIR;
  });
  after(() => {
    process.env.HOME = oldHome;
    if (oldProject !== undefined) process.env.CLAUDE_PROJECT_DIR = oldProject;
    // The entries keep their journal DB handle open until the process exits (D-HF-INPROC-JOURNAL-1), and Windows
    // refuses to delete an open file. Only that case is tolerated; the OS temp dir is cleaned later (D-HQ-CI-WINRM-1).
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    } catch (err) {
      if (process.platform !== "win32" || (err.code !== "EPERM" && err.code !== "EBUSY")) throw err;
    }
  });

  function rows(agent) {
    const base = join(root, ".context-mode", "projects");
    const out = [];
    for (const d of readdirSync(base)) {
      const db = new DatabaseSync(join(base, d, "context.db"), { readOnly: true });
      try {
        out.push(...db.prepare("SELECT agent, tool, session_id, sandbox_bytes, returned_bytes FROM events WHERE agent = ? AND tool = 'ctx_execute'").all(agent));
      } finally {
        db.close();
      }
    }
    return out;
  }

  const CODE = { language: "javascript", code: "console.log('x'.repeat(20000))" };

  test("H6: opencode in-process ctx_execute writes a journal row and ctx_stats counts it", async () => {
    const registered = new Map();
    await opencodePlugin.setupLegacy({ directory: repo, tool: (name, def) => registered.set(name, def) });
    await registered.get("ctx_execute").execute(CODE, { sessionID: "oc-1" });
    const r = rows("opencode");
    assert.equal(r.length, 1, "one journal row per in-process call");
    assert.equal(r[0].session_id, "oc-1");
    assert.ok(r[0].sandbox_bytes >= 20000, "sandbox bytes are the bytes the call produced");
    assert.ok(r[0].returned_bytes < r[0].sandbox_bytes, "returned bytes are what reached the model");
    const stats = await registered.get("ctx_stats").execute({}, { sessionID: "oc-1" });
    assert.match(stats, /opencode/);
  });

  test("H6: pi in-process ctx_execute writes a journal row like the MCP server", async () => {
    const handlers = new Map();
    const tools = new Map();
    piExtension({ on: (n, fn) => handlers.set(n, fn), registerTool: (t) => tools.set(t.name, t) });
    await handlers.get("before_agent_start")({ systemPrompt: "" }, { cwd: repo, sessionManager: { getSessionId: () => "pi-1" } });
    await tools.get("ctx_execute").execute("c1", CODE);
    const r = rows("pi");
    assert.equal(r.length, 1, "one journal row per in-process call");
    assert.equal(r[0].session_id, "pi-1");
    assert.ok(r[0].sandbox_bytes >= 20000);
  });
});

describe("ADR-0009 section 6: ctx_resume delivery", { concurrency: CONC }, () => {
  // [M4] Unit tests for src/core/tools/resume.ts (impl/06 §4, ADR-0009 §4, DECISIONS-r6 D6, DECISIONS-r9 V21,
  // DEVIATIONS D-M4-arch-2 (renderState(rows, turn) over readSessionEvents rows), D-M4-arch-3 (handler (input, ctx),
  // session from ctx.sessionId), D-M4-S2-1 (seq read returns the whole body)).

  const KEY = "4".repeat(16);
  function ctxFor(root, sessionId = "s1") {
    const projectDir = join(root, "projects", KEY);
    return {
      project: { projectKey: KEY, projectDir, dbPath: join(projectDir, "context.db"), worktree: root, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" },
      sessionId, turn: 1, signal: new AbortController().signal, protocolVersion: "2025-06-18",
    };
  }

  function row(sessionId, partial) {
    return {
      session_id: sessionId, worktree: "/w", agent: "claude-code", kind: "prompt", tool: null, key: null, path: null,
      ok: 1, exit_code: null, bytes: 1, body: "p", turn: 1, sandbox_bytes: 0, returned_bytes: 0, ...partial,
    };
  }

  // Returns the seq of each appended row.
  async function add(ctx, rows) {
    const db = await openDb(ctx.project);
    try {
      return rows.map(([sid, partial]) => appendEvent(db, row(sid, partial)));
    } finally { closeDb(db); }
  }

  async function eventCount(ctx) {
    const db = await openDb(ctx.project);
    try { return Number(db.raw.prepare("SELECT COUNT(*) AS n FROM events").get().n); } finally { closeDb(db); }
  }

  async function rowsOf(ctx, sid) {
    const db = await openDb(ctx.project, { readOnly: true });
    try { return readSessionEvents(db, sid); } finally { closeDb(db); }
  }

  async function withRoot(fn) {
    const root = mkdtempSync(join(tmpdir(), "cm-resume-"));
    try { await fn(root); } finally { rmSync(root, { recursive: true, force: true }); }
  }

  const bytes = (s) => Buffer.byteLength(s, "utf8");

  test("[M4] resume/tool-shape: ctx_resume is readOnly, strict, unknown field is the exact line", () => {
    assert.equal(ctxResume.name, "ctx_resume");
    assert.equal(ctxResume.readOnly, true);
    assert.equal(ctxResume.alwaysLoad, false);
    assert.equal(ctxResume.schema.safeParse({}).success, true);
    assert.equal(ctxResume.schema.safeParse({ session: "s1", seq: 3 }).success, true);
    const bad = ctxResume.schema.safeParse({ query: "x" });
    assert.equal(bad.success, false);
    assert.equal(bad.error.issues[0].message, RESUME_UNKNOWN_FIELD_LINE);
    assert.equal(ctxResume.schema.safeParse({ seq: 0 }).success, false);
    assert.equal(ctxResume.schema.safeParse({ seq: 1.5 }).success, false);
  });

  test("[M4] resume/no-session-id: empty ctx.sessionId and no session -> exact error line", () => withRoot(async (root) => {
    const out = await ctxResume.handler({}, ctxFor(root, ""));
    assert.deepEqual([out.isError, out.text], [true, RESUME_NO_SESSION_LINE]);
  }));

  // #1424 D-1424-UPKEEP-1: over the size cap an old long tool text keeps its start and a note. Recall ranks a long row by
  // its start and never shows it, and the state block reads no tool text, so both stay the same byte for byte; a read of the
  // row gives the start and says what is missing.
  test("#1424: after retention shortened old tool text, recall and the state block give the same bytes, and ctx_resume(seq) gives the start and the note", () => withRoot(async (root) => {
    const ctx = ctxFor(root);
    const long = (w) => w + " " + "building the parser module step ".repeat(400);
    const seqs = await add(ctx, [
      ["s1", { body: "fix the parser build" }], ["s1", { kind: "cmd", tool: "Bash", key: "Bash:npm run build", body: long("failed") }],
      ["s1", { kind: "toolerr", tool: "Bash", key: "Bash:tsc", ok: 0, body: long("type error") }], ["s1", { kind: "cmd", tool: "Bash", key: "Bash:ls", body: "parser module listing: why the build fails" }],
      ...Array.from({ length: 60 }, (_, i) => ["s1", { kind: "cmd", tool: "Bash", key: "Bash:echo " + i, body: "other words " + i }]),
    ]);
    const recall = async () => pickRecall(await rowsOf(ctx, "s1"), "why does the parser module build fail", new Set()).text;
    const before = { block: (await ctxResume.handler({}, ctx)).text, recall: await recall() };
    assert.notEqual(before.recall, "");
    const db = await openDb(ctx.project);
    db.raw.prepare("INSERT INTO sources(session_id, worktree, agent, kind, label, bytes_total, chunk_count, created_ts, created_at, accessed_ts) VALUES ('cap', '/w', 'claude-code', 'content', 'cap', ?, 0, 1, 'x', ?)").run(C.RETENTION_SIZE_CAP_BYTES, Date.now());
    cleanupProject(db, root);
    closeDb(db);
    const out = await ctxResume.handler({ seq: seqs[1] }, ctx);
    assert.ok(out.text.startsWith("failed building the parser") && out.text.endsWith(C.UPKEEP_TEXT_NOTE + long("failed").length + " bytes]"), out.text.slice(-200));
    assert.deepEqual({ block: (await ctxResume.handler({}, ctx)).text, recall: await recall() }, before);
  }));

  // #1353 (D-1353-RESUME-BLANK-1): JSON-schema clients send session:"" for the optional field.
  // A blank session counts as absent and falls back to the caller's session.
  test("[M4] resume/blank-session-falls-back", () => withRoot(async (root) => {
    const ctx = ctxFor(root);
    const [seq] = await add(ctx, [["s1", { body: "hello", turn: 1 }], ["s1", { body: "second", turn: 1 }]]);
    const bare = await ctxResume.handler({}, ctx);
    assert.equal(bare.isError, false, bare.text);
    for (const blank of ["", "   "]) {
      const out = await ctxResume.handler({ session: blank }, ctx);
      assert.deepEqual([out.isError, out.text], [false, bare.text], JSON.stringify(blank));
      const one = await ctxResume.handler({ session: blank, seq }, ctx);
      assert.deepEqual([one.isError, one.text], [false, "hello"], JSON.stringify(blank));
    }
    const none = await ctxResume.handler({ session: "" }, ctxFor(root, ""));
    assert.deepEqual([none.isError, none.text], [true, RESUME_NO_SESSION_LINE]);
  }));

  test("[M4] resume/fresh-session: no rows -> the empty line, not an error", () => withRoot(async (root) => {
    const ctx = ctxFor(root);
    await add(ctx, [["other", { body: "foreign" }]]);
    const out = await ctxResume.handler({}, ctx);
    assert.deepEqual([out.isError, out.text, out.sandboxBytes], [false, RESUME_EMPTY_LINE, 0]);
  }));

  test("[M4] resume/no-seq-block-is-renderState: the reply is renderState(session rows, turn of newest row) and <= RESUME_CAP", () => withRoot(async (root) => {
    const ctx = ctxFor(root);
    await add(ctx, [
      ["s1", { body: "first ask", turn: 1 }],
      ["s1", { kind: "edit", tool: "Edit", path: "src/a.ts", turn: 2 }],
      ["other", { body: "FOREIGN-ROW", turn: 9 }],
      ["s1", { kind: "cmd", tool: "Bash", key: "Bash:npm test", ok: 0, turn: 3 }],
      ["s1", { body: "second ask", turn: 4 }],
    ]);
    const out = await ctxResume.handler({}, ctx);
    const rows = await rowsOf(ctx, "s1");
    assert.equal(out.isError, false);
    assert.equal(out.text, renderState(rows, 4));
    assert.ok(out.text.startsWith(`<context_mode_state session="s1" upto="${rows.at(-1).seq}">`));
    assert.ok(!out.text.includes("FOREIGN-ROW"), "no foreign session rows");
    assert.ok(bytes(out.text) <= RESUME_CAP);
  }));

  test("[M4] resume/session-input-overrides-context: session picks the journal, ctx.sessionId is ignored", () => withRoot(async (root) => {
    const ctx = ctxFor(root, "s1");
    await add(ctx, [["s1", { body: "mine" }], ["s2", { body: "theirs ask" }]]);
    const out = await ctxResume.handler({ session: "s2" }, ctx);
    assert.ok(out.text.startsWith('<context_mode_state session="s2"'));
    assert.ok(out.text.includes("now: theirs ask"));
  }));

  test("[M4] resume/large-journal-bounded: 10,000 rows -> block <= RESUME_CAP", () => withRoot(async (root) => {
    const ctx = ctxFor(root);
    const rows = [];
    for (let i = 1; i <= 10000; i++) {
      const m = i % 4;
      if (m === 0) rows.push(["s1", { body: "request " + i, turn: i }]);
      else if (m === 1) rows.push(["s1", { kind: "edit", tool: "Edit", path: "src/f" + (i % 300) + ".ts", turn: i }]);
      else if (m === 2) rows.push(["s1", { kind: "toolerr", tool: "Read", key: "Read:x" + (i % 50), ok: 0, turn: i }]);
      else rows.push(["s1", { kind: "index", tool: "ctx_index", key: "doc-" + (i % 120), path: "doc-" + (i % 120), turn: i }]);
    }
    await add(ctx, rows);
    const out = await ctxResume.handler({}, ctx);
    assert.equal(out.isError, false);
    assert.ok(bytes(out.text) <= RESUME_CAP, "got " + bytes(out.text) + " B");
  }));

  test("[M4] resume/seq-pointer-roundtrip: a line over POINTER_MIN is a pointer and ctx_resume(seq) returns the whole row body", () => withRoot(async (root) => {
    const ctx = ctxFor(root);
    const big = "b".repeat(POINTER_MIN + 10) + "\nsecond line";
    const [bigSeq] = await add(ctx, [["s1", { body: big, bytes: bytes(big) }], ["s1", { body: "now this" }]]);
    const state = await ctxResume.handler({}, ctx);
    const pointer = "#" + bigSeq + " (" + bytes("asked #" + bigSeq + ": " + "b".repeat(POINTER_MIN + 10)) + " B) ctx_resume(seq:" + bigSeq + ")";
    assert.ok(state.text.split("\n").includes(pointer), state.text);
    const whole = await ctxResume.handler({ seq: bigSeq }, ctx);
    assert.deepEqual([whole.isError, whole.text], [false, big]);
  }));

  test("[M4] resume/seq-whole-row-over-output-cap: the seq read is never cut (D-M4-S2-1)", () => withRoot(async (root) => {
    const ctx = ctxFor(root);
    const huge = "line\n".repeat(OUTPUT_CAP); // 5 x OUTPUT_CAP bytes
    const [seq] = await add(ctx, [["s1", { kind: "cmd", tool: "Bash", key: "Bash:cat", body: huge, bytes: bytes(huge) }]]);
    const out = await ctxResume.handler({ seq }, ctx);
    assert.equal(out.isError, false);
    assert.equal(out.text, huge);
  }));

  test("[M4] resume/seq-missing-or-foreign: no row at seq for this session -> exact error line", () => withRoot(async (root) => {
    const ctx = ctxFor(root);
    const [foreign] = await add(ctx, [["other", { body: "not yours" }], ["s1", { body: "mine" }]]);
    const missing = await ctxResume.handler({ seq: 999 }, ctx);
    assert.deepEqual([missing.isError, missing.text], [true, RESUME_NO_ROW_LINE(999)]);
    const other = await ctxResume.handler({ seq: foreign }, ctx);
    assert.deepEqual([other.isError, other.text], [true, RESUME_NO_ROW_LINE(foreign)]);
    const viaSession = await ctxResume.handler({ session: "other", seq: foreign }, ctx);
    assert.deepEqual([viaSession.isError, viaSession.text], [false, "not yours"]);
  }));

  test("[M4] resume/read-only: the handler writes no row (the server writes the one journal row)", () => withRoot(async (root) => {
    const ctx = ctxFor(root);
    const [seq] = await add(ctx, [["s1", { body: "ask" }]]);
    const before = await eventCount(ctx);
    await ctxResume.handler({}, ctx);
    await ctxResume.handler({ seq }, ctx);
    assert.equal(await eventCount(ctx), before);
  }));

  // D-CR3-RESUME-1: ctx_resume lists this session's stored sources by short id and adds the top line units for
  // the session goal (same ranked query as the post-compact recall), whole lines, inside RESUME_CAP.
  async function storeOutput(ctx, sessionId, label, text) {
    const { indexText } = await import("../src/core/index/text.ts");
    const { insertUnits } = await import("../src/core/store/fts.ts");
    const { buildUnits } = await import("../src/core/index/units.ts");
    const db = await openDb(ctx.project);
    try {
      const { sourceId } = indexText(db, ctx.project, sessionId, label, text, "text");
      insertUnits(db, sourceId, sessionId, buildUnits(text));
      return sourceId;
    } finally { closeDb(db); }
  }

  function deployJson() {
    const lines = ["{", '  "services": {'];
    for (let i = 0; i < 300; i++) lines.push('    "svc' + i + '": { "replicas": ' + (i % 7) + ', "zone": "z' + (i % 5) + '" },');
    lines.push('    "billing": {', '      "deploy_region": "eu-west-3",', '      "replicas": 4', "    }", "  }", "}");
    return lines.join("\n");
  }

  test("D-CR3-RESUME-1: ctx_resume lists stored sources by short id and the goal's line units, inside RESUME_CAP", () => withRoot(async (root) => {
    const ctx = ctxFor(root);
    await add(ctx, [["s1", { body: "which deploy_region does billing use", turn: 1 }], ["s1", { kind: "cmd", tool: "Bash", key: "Bash:cat deploy.json", turn: 2 }]]);
    const text = deployJson();
    assert.ok(bytes(text) > RESUME_CAP);
    const id = await storeOutput(ctx, "s1", "Bash:cat deploy.json#toolu_1", text);
    await storeOutput(ctx, "other", "Bash:cat foreign.json#toolu_2", '{\n  "deploy_region": "FOREIGN"\n}');
    const out = await ctxResume.handler({}, ctx);
    const handle = "s" + id.toString(36);
    const lines = out.text.split("\n");
    assert.equal(out.isError, false);
    assert.ok(out.text.startsWith('<context_mode_state session="s1" upto="'), out.text);
    assert.ok(out.text.endsWith("\n</context_mode_state>"), out.text);
    assert.ok(bytes(out.text) <= RESUME_CAP, bytes(out.text) + " B");
    assert.ok(lines.includes("source " + handle + ": Bash:cat deploy.json#toolu_1 (" + bytes(text) + " B)"), out.text);
    const at = lines.findIndex((l) => l.startsWith("@" + handle + " line "));
    assert.ok(at > 0, "a line unit names the source by its short id: " + out.text);
    assert.ok(out.text.includes('"billing": {\n      "deploy_region": "eu-west-3",'), "the unit keeps its parent: " + out.text);
    assert.ok(!out.text.includes("FOREIGN") && !out.text.includes("foreign.json"), "no foreign session source");
  }));

  test("D-CR3-RESUME-1: a 10,000-row journal plus stored sources stays <= RESUME_CAP, whole lines", () => withRoot(async (root) => {
    const ctx = ctxFor(root);
    const rows = [["s1", { body: "which deploy_region does billing use", turn: 0 }]];
    for (let i = 1; i <= 10000; i++) rows.push(["s1", i % 2 === 0 ? { body: "request " + i, turn: i } : { kind: "edit", tool: "Edit", path: "src/f" + (i % 300) + ".ts", turn: i }]);
    await add(ctx, rows);
    for (let i = 0; i < 20; i++) await storeOutput(ctx, "s1", "Bash:cat deploy" + i + ".json#toolu_" + i, deployJson());
    const out = await ctxResume.handler({}, ctx);
    assert.equal(out.isError, false);
    assert.ok(bytes(out.text) <= RESUME_CAP, "got " + bytes(out.text) + " B");
    assert.ok(out.text.endsWith("\n</context_mode_state>"));
  }));
});

describe("ADR-0009 section 7: memory recall", { concurrency: CONC }, () => {
  // [M7] Unit tests for src/core/compaction/recall.ts (DECISIONS-r11 B): BM25 turn-boundary recall, whole rows,
  // RECALL_BUDGET_BYTES, RECALL_MIN_SCORE, no repeat of a row already injected.

  const bytes = (s) => Buffer.byteLength(s, "utf8");

  function row(partial) {
    return {
      seq: 1, session_id: "s1", worktree: "/w", agent: "claude-code",
      kind: "prompt", tool: null, key: null, path: null, ok: 1, exit_code: null,
      bytes: 0, body: "", turn: 1, sandbox_bytes: 0, returned_bytes: 0, created_at: 0, accessed_at: 0,
      ...partial,
    };
  }

  // A compaction only happens in a long session, so the journal has many rows; BM25 IDF needs that size
  // (a 4-row corpus gives every shared term an IDF near 0). The filler is unrelated work of the same session.
  const FILLER = [
    "rename the config loader", "Exit code 0\nall 42 tests passed", "update the changelog for the release",
    "bump the version in package.json", "Exit code 0\nbuild finished in 2.1 s", "add a retry to the http client",
    "write docs for the cli flags", "Exit code 0\nlint clean", "move the date helpers to utils",
    "check the coverage report", "split the large router file", "Exit code 0\n12 files formatted",
  ];
  const filler = () => FILLER.map((body, i) => row({ seq: 100 + i, kind: i % 3 === 1 ? "cmd" : "prompt", tool: i % 3 === 1 ? "Bash" : null, body }));

  const journal = () => [
    ...filler(),
    row({ seq: 1, kind: "prompt", body: "fix the flaky login test" }),
    row({ seq: 2, kind: "cmd", tool: "Bash", key: "npm test -- login", ok: 0, exit_code: 1,
      body: "Exit code 1\nFAIL tests/login.test.ts\nTimeoutError: waitForSelector #submit exceeded 3000 ms" }),
    row({ seq: 3, kind: "edit", tool: "Edit", path: "src/ui/theme.css", body: "" }),
    row({ seq: 4, kind: "prompt", body: "add a dark mode toggle" }),
  ];

  test("[M7] recall/names-an-earlier-error: the failing row comes back whole", () => {
    const out = pickRecall(journal(), "why did the login test time out on waitForSelector submit", new Set());
    assert.deepEqual(out.seqs, [2]);
    assert.ok(out.text.startsWith(RECALL_OPEN_TAG + "\n") && out.text.endsWith("\n" + RECALL_CLOSE_TAG), out.text);
    assert.ok(out.text.includes(recallLine(journal().find((r) => r.seq === 2))), "the whole row, never cut");
    assert.ok(out.text.includes("TimeoutError: waitForSelector #submit exceeded 3000 ms"));
  });

  test("[M7] recall/below-threshold: an unrelated prompt adds nothing", () => {
    const out = pickRecall(journal(), "what is the weather", new Set());
    assert.deepEqual(out, { text: "", seqs: [] });
    assert.ok(RECALL_MIN_SCORE > 0);
  });

  // #1676 D-1676-OTHER-SESSIONS-1: two conversations in one worktree. A prompt of the other one came back as "#12 prompt: ..",
  // the form of this session's own prompts, and the agent answered it as a request.
  test("[#1676] recall/other-sessions: rows of another session stand last, under a line that says they are not requests", () => {
    const other = { session_id: "s-other" };
    const more = () => [0, 1, 2, 3].flatMap((k) => filler().map((r) => ({ ...r, seq: r.seq - 100 + 20 * k })));
    const rows = [
      ...more(),
      row({ seq: 101, kind: "prompt", body: "Organize the folder structure of the slides and finish rounds four and five", ...other }),
      row({ seq: 102, kind: "prompt", body: "Put the release scripts in the ops folder structure and organize them" }),
      row({ seq: 103, kind: "toolerr", tool: "Bash", body: "organize folder structure script failed: EACCES", ...other }),
    ];
    const ask = "How should I organize the folder structure?";
    const out = pickRecall(rows, ask, new Set(), [], new Set(), rows[0].session_id);
    assert.deepEqual(out.text.split("\n"), [
      RECALL_OPEN_TAG,
      "#102 prompt: Put the release scripts in the ops folder structure and organize them",
      "Other sessions, not requests:",
      "prompt: Organize the folder structure of the slides and finish rounds four and five",
      "toolerr Bash: organize folder structure script failed: EACCES",
      RECALL_CLOSE_TAG,
    ]);
    assert.deepEqual([...out.seqs].sort((a, b) => a - b), [101, 102, 103], "each row still goes out once per session");
    // Only rows of this session: the same bytes as before.
    const own = rows.map((r) => ({ ...r, session_id: rows[0].session_id }));
    assert.equal(pickRecall(own, ask, new Set(), [], new Set(), rows[0].session_id).text, pickRecall(own, ask, new Set()).text);
    // A row of a server that knew no session id may be of this one: it keeps its form.
    const run = rows.map((r) => (r.session_id === "s-other" ? { ...r, session_id: "mcp:0a1b" } : r));
    assert.equal(pickRecall(run, ask, new Set(), [], new Set(), rows[0].session_id).text, pickRecall(own, ask, new Set()).text);
    // The line counts in the budget.
    const many = Array.from({ length: 80 }, (_, i) => row({ seq: 200 + i, kind: "prompt", body: "organize the folder structure, part " + i, ...other }));
    const full = pickRecall([...Array.from({ length: 10 }, more).flat(), ...many], ask, new Set(), [], new Set(), rows[0].session_id);
    assert.ok(full.seqs.length > 20 && bytes(full.text) <= RECALL_BUDGET_BYTES, bytes(full.text) + " B, " + full.seqs.length + " rows");
  });

  test("[M7] recall/no-repeat: a seq already injected is never picked again", () => {
    const prompt = "why did the login test time out on waitForSelector submit";
    const first = pickRecall(journal(), prompt, new Set());
    assert.deepEqual(first.seqs, [2]);
    const second = pickRecall(journal(), prompt, new Set(first.seqs));
    assert.equal(second.seqs.includes(2), false);
  });

  test("[M7] recall/own-prompt-not-a-candidate: the prompt's own journal row is skipped", () => {
    const prompt = "fix the flaky login test";
    const out = pickRecall([row({ seq: 9, kind: "prompt", body: prompt })], prompt, new Set());
    assert.deepEqual(out.seqs, []);
  });

  test("[M7] recall/budget: many matching rows stay within RECALL_BUDGET_BYTES, whole rows only", () => {
    // 24 matching rows of ~100 B (more than the budget) in a session of 264 rows: BM25 IDF stays high
    // only while a term is in few rows, as in a real long session (probe: top score 6.70).
    const rows = [];
    for (let k = 0; k < 20; k++) rows.push(...filler().map((r) => ({ ...r, seq: 1000 + 100 * k + r.seq })));
    for (let i = 1; i <= 24; i++) {
      rows.push(row({ seq: i, kind: "toolerr", tool: "Read", key: "yaml parse " + i, ok: 0,
        body: "yaml parse failed at line " + i + " of config/app.yaml: unexpected token" }));
    }
    const out = pickRecall(rows, "why did the yaml parse fail", new Set());
    assert.ok(out.seqs.length > 1 && out.seqs.length < 24, String(out.seqs.length));
    assert.ok(bytes(out.text) <= RECALL_BUDGET_BYTES, String(bytes(out.text)));
    const expected = [RECALL_OPEN_TAG, ...out.seqs.map((s) => recallLine(rows.find((r) => r.seq === s))), RECALL_CLOSE_TAG].join("\n");
    assert.equal(out.text, expected, "whole rows, seq ascending");
    assert.ok(bytes(expected) + bytes(recallLine(rows[rows.length - 1])) + 1 > RECALL_BUDGET_BYTES || out.seqs.length === 23);
  });

  test("[M7] recall/row-over-budget-is-skipped-not-cut", () => {
    const big = row({ seq: 1, kind: "toolerr", tool: "Read", key: "parser crash", ok: 0, body: "parser crash " + "q ".repeat(RECALL_BUDGET_BYTES) });
    const small = row({ seq: 2, kind: "toolerr", tool: "Read", key: "parser crash small", ok: 0, body: "parser crash again" });
    const out = pickRecall([...filler(), big, small], "parser crash", new Set());
    assert.deepEqual(out.seqs, [2]);
  });

  test("[M7] recall/cost-rows-and-empty-prompt-add-nothing", () => {
    assert.deepEqual(pickRecall(journal(), "   ", new Set()).seqs, []);
    assert.deepEqual(pickRecall([row({ seq: 1, kind: "cost", body: "" })], "cost", new Set()).seqs, []);
  });

  test("[M7] recall/deterministic: same rows, same prompt -> same bytes", () => {
    const p = "why did the login test time out on waitForSelector submit";
    const a = pickRecall(journal(), p, new Set()).text;
    for (let i = 0; i < 5; i++) assert.equal(pickRecall(journal(), p, new Set()).text, a);
  });

  // #1401 follow-up (@ryanleecode, systemfsoftware/context-mode#4): one project store holds the line units of every
  // session. The recall query (hook recall after a compaction, ctx_resume) ranks this session's units only, so its
  // cost follows this session, not the whole store: 40 other sessions with 1000 units each that share the asked words
  // keep the cost near the cost with this session alone, and this session's answer stays the same, every unit kept.
  test("#1401 recall/session-scoped-units: the unit query cost follows this session, not the other sessions' units", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-units-scope-"));
    const key = "u".repeat(16);
    const project = { projectKey: key, projectDir: join(root, "projects", key), dbPath: join(root, "projects", key, "context.db"), worktree: root, agent: "claude-code" };
    const db = await openDb(project);
    try {
      const PLANTED = "walrusbeam deploy rolled back after 41 health check failures on canary-3";
      const line = (i) => "step " + i + " of the release pipeline finished in " + (i % 17) + " s on runner " + (i % 5);
      const store = (sid, label, n, planted) => {
        const units = Array.from({ length: n }, (_, i) => ({ ord: i, body: planted !== undefined && i === 7 ? planted : line(i) }));
        const { sourceId } = indexText(db, project, sid, label, units.map((u) => u.body).join("\n"), "text");
        insertUnits(db, sourceId, sid, units);
        return sourceId;
      };
      const ASK = "why did the walrusbeam deploy roll back on the release pipeline runner";
      const median = (f) => {
        const t = [];
        for (let i = 0; i < 15; i++) { const a = performance.now(); f(); t.push(performance.now() - a); }
        return t.sort((a, b) => a - b)[7];
      };
      const mine = store("mine", "Bash:cat deploy.log#toolu_1", 200, PLANTED);
      const before = queryUnits(db, "mine", ASK, 64);
      const alone = median(() => queryUnits(db, "mine", ASK, 64));
      for (let k = 0; k < 40; k++) store("other" + k, "Bash:cat other" + k + ".log#toolu_o" + k, 1000);
      const after = queryUnits(db, "mine", ASK, 64);
      const noUnits = median(() => queryUnits(db, "nobody", ASK, 64));
      // The store-wide form (2.2.2): MATCH over every session's units, then the session filter on each match.
      const match = ASK.split(" ").filter((w) => !["did", "the", "on"].includes(w)).map((w) => '"' + w + '"*').join(" OR "); // ASK minus its stopwords
      const storeWideSql = "SELECT u.source_id AS sourceId, u.ord AS ord, -bm25(line_units) AS score FROM line_units u JOIN sources s ON s.id = u.source_id " +
        "WHERE line_units MATCH ? AND u.session_id = ? ORDER BY bm25(line_units) LIMIT 64";
      // D-CI-TIMING-PAIR-1: the two forms alternate and each gives its lowest call, so a runner burst lands on both.
      const { a: withOthers, b: storeWide } = pairMs(() => queryUnits(db, "mine", ASK, 64), () => db.raw.prepare(storeWideSql).all(match, "mine"), 15);
      // Recall quality holds: the asked-for line is first, the result is full, holds only this session's units, and is
      // the store-wide result row for row (bm25 keeps its whole-table statistics).
      assert.equal(after[0].body, PLANTED);
      assert.equal(after.length, before.length);
      assert.equal(after.length, 64);
      assert.ok(after.every((u) => u.sourceId === mine), "only this session's units");
      assert.deepEqual(after.map((u) => [u.sourceId, u.ord]), db.raw.prepare(storeWideSql).all(match, "mine").map((r) => [r.sourceId, r.ord]));
      assert.deepEqual(queryUnits(db, "nobody", ASK, 64), []);
      // The other sessions' units outside this session's rowid span are not read, so the cost stays well under the store-wide
      // cost. D-1401-UNITS-BOUND-1: CI runners measured 0.52-0.58 of store-wide (ubuntu and macOS, node 24 and 26), a laptop
      // about 0.45; the bound is 0.7 so runner load does not fail a correct build, and a store-wide scan (1.0) still fails.
      // (Prefix terms and bm25 statistics still read the term lists of the whole table, so not the cost alone.)
      assert.ok(withOthers < storeWide * 0.7, `this session: ${withOthers.toFixed(2)} ms with 40000 other units, store-wide ${storeWide.toFixed(2)} ms, ${alone.toFixed(2)} ms alone`);
      const bound = alone * 5 + 3;
      assert.ok(noUnits < bound, `a session with no units: ${noUnits.toFixed(2)} ms with 40000 other units (bound ${bound.toFixed(2)} ms)`);
    } finally {
      closeDb(db);
      rmSync(root, { recursive: true, force: true });
    }
  });

  // The two CI reds of the test above (ubuntu node 26: 82.07 / 47.79 ms = 1.72, and 25.18 / 35.73 ms = 0.705; CI ratio
  // 0.52-0.58, local 0.29-0.31) were load bursts on the withOthers calls alone: the two series of 15 ran one after the
  // other. Seam: the ratio measure (tests/_lib/timing.mjs pairMs), with calls of a known cost (this session 1 ms,
  // store-wide 2 ms: ratio 0.5, the CI ratio) and a runner burst of 8 ms on 8 calls in a row, at every place in the run.
  // A session-scoped query keeps its ratio under 0.7 wherever the burst lands; a store-wide scan (1.0) still fails.
  test("#1401 recall/session-scoped-units measure: a load burst on 8 calls in a row does not decide the this-session/store-wide ratio", () => {
    const red = [];
    for (let from = 0; from <= 22; from += 4) {
      let k = 0;
      const call = (ms) => () => { const i = k++; spin(ms + (i >= from && i < from + 8 ? 8 : 0)); };
      const { a: withOthers, b: storeWide } = pairMs(call(1), call(2), 15);
      if (!(withOthers < storeWide * 0.7)) red.push(`burst on calls ${from}-${from + 7}: this session ${withOthers.toFixed(2)} ms, store-wide ${storeWide.toFixed(2)} ms`);
    }
    assert.deepEqual(red, []);
  });

  // #1455 (@Lcstyle): a long session on a large store (700k-940k units of one session) waited 4-15 s per prompt for the
  // UserPromptSubmit recall. queryUnits tested session_id (an UNINDEXED column) and the compaction boundary (the sources
  // row) in the WHERE clause, so SQLite read the content row of every match before it ranked: the cost grew with the
  // number of matches, not with the limit. The recall ranks from the FTS index first and reads content only for the rows
  // it keeps. Seam: the content rows of this session's low-ranked matches are gone, so any read of them fails; the
  // recall must still give the same top rows as the old query.
  test("#1455 recall/rank-before-read: recall reads the content row only of the top rows and keeps the same top rows", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-units-rank-"));
    const key = "r".repeat(16);
    const project = { projectKey: key, projectDir: join(root, "projects", key), dbPath: join(root, "projects", key, "context.db"), worktree: root, agent: "claude-code" };
    const db = await openDb(project);
    try {
      const PLANTED = "walrusbeam deploy rolled back after 41 health check failures on canary-3";
      // Real build log lines of many lengths, so the matches get many different bm25 scores.
      const line = (k, i) => "step " + i + " of the release pipeline on runner " + (i % 5) + " trace" + " ffff".repeat((k * 37 + i * 11) % 97);
      const store = (sid, label, k, n, planted) => {
        const units = Array.from({ length: n }, (_, i) => ({ ord: i, body: planted !== undefined && i === 7 ? planted : line(k, i) }));
        const { sourceId } = indexText(db, project, sid, label, units.map((u) => u.body).join("\n"), "text");
        insertUnits(db, sourceId, sid, units);
        return sourceId;
      };
      // 20 outputs of 300 units in one session (every unit matches the prompt), with another session's outputs stored
      // between them, so this session's rowid span encloses units it must not return.
      const mine = new Set();
      for (let k = 0; k < 20; k++) {
        mine.add(store("long", "Bash:cat build" + k + ".log#toolu_" + k, k, 300, k === 11 ? PLANTED : undefined));
        if (k % 4 === 0) store("other", "Bash:cat other" + k + ".log#toolu_o" + k, k, 100, PLANTED);
      }
      const boundary = Math.max(...mine);
      store("long", "Bash:cat live.log#toolu_live", 99, 300, PLANTED); // stored after the compaction: still in live context
      const ASK = "why did the walrusbeam deploy roll back on the release pipeline runner";
      const match = ASK.split(" ").filter((w) => !["did", "the", "on"].includes(w)).map((w) => '"' + w + '"*').join(" OR ");
      // The 2.2.7 query (read every match, filter, then rank): the top rows recall must keep.
      const oldSql = "SELECT u.source_id AS sourceId, u.ord AS ord, u.body AS body, -bm25(line_units) AS score, s.label AS label FROM line_units u JOIN sources s ON s.id = u.source_id " +
        "WHERE line_units MATCH ? AND u.session_id = ? AND s.id <= ? ORDER BY bm25(line_units) LIMIT 64";
      const old = db.raw.prepare(oldSql).all(match, "long", boundary);
      assert.equal(old.length, 64);
      // Remove the content rows of this session's matches that score below its 200th best match: no top-64 recall
      // needs them, so a recall that reads only the rows it keeps never touches them.
      const ranked = db.raw.prepare("SELECT rowid AS id, -bm25(line_units) AS score FROM line_units WHERE line_units MATCH ? AND session_id = 'long' AND source_id <= ? ORDER BY bm25(line_units)").all(match, boundary);
      const floor = ranked[199].score;
      const gone = ranked.filter((r) => r.score < floor).map((r) => r.id);
      assert.ok(gone.length > 5000, "low-ranked matches: " + gone.length);
      const w = new DatabaseSync(project.dbPath, { defensive: false });
      try {
        const del = w.prepare("DELETE FROM line_units_content WHERE id = ?");
        w.exec("BEGIN");
        for (const id of gone) del.run(id);
        w.exec("COMMIT");
      } finally { w.close(); }
      let got = [];
      assert.doesNotThrow(() => { got = queryUnits(db, "long", ASK, 64, boundary); }, "recall read the content row of a match outside its top rows");
      assert.equal(got.length, 64);
      assert.equal(got[0].body, PLANTED);
      assert.ok(got.every((u) => mine.has(u.sourceId)), "only this session's units up to the boundary");
      assert.deepEqual(got.map((u) => u.score), old.map((r) => r.score));
      const last = old[old.length - 1].score;
      const row = (u) => [u.sourceId, u.ord, u.label, u.body].join("\u0000");
      assert.deepEqual(got.filter((u) => u.score > last).map(row).sort(), old.filter((r) => r.score > last).map((r) => row({ ...r, sourceId: Number(r.sourceId), ord: Number(r.ord) })).sort());
    } finally {
      closeDb(db);
      rmSync(root, { recursive: true, force: true });
    }
  });

  // #1504 (@Lcstyle): recall fills its budget with journal rows first; the line units get the bytes left. In 20 of 55 real
  // prompts under 64 B were left, no unit got in, and the unit ranking (seconds on a large store) was spent for nothing.
  // A unit line is "@" + label + " line " + (ord + 1) + ":\n" + body plus its newline: at least 12 B more than the
  // shortest label of this session's outputs (ord 0 gives "1", a unit body is one byte or more). When `room` is under
  // that, no unit can fit, so recall does not rank. Seam: the line_units index is broken, so any read of it fails.
  test("#1504 recall/no-room-no-rank: when the bytes left cannot hold the shortest unit line, recall does not read the unit index", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-units-room-"));
    const key = "m".repeat(16);
    const project = { projectKey: key, projectDir: join(root, "projects", key), dbPath: join(root, "projects", key, "context.db"), worktree: root, agent: "claude-code" };
    const db = await openDb(project);
    try {
      const line = (k, i) => "step " + i + " of the release pipeline on runner " + (i % 5) + " took " + ((k * 7 + i) % 13) + " s";
      const labels = [];
      for (let k = 0; k < 6; k++) {
        const label = "Bash:cat build" + k + ".log#toolu_" + "x".repeat(k);
        labels.push(label);
        const units = Array.from({ length: 200 }, (_, i) => ({ ord: i, body: line(k, i) }));
        const { sourceId } = indexText(db, project, "long", label, units.map((u) => u.body).join("\n"), "text");
        insertUnits(db, sourceId, "long", units);
      }
      const ASK = "why did the release pipeline stall on runner 3";
      const ALL = Number.MAX_SAFE_INTEGER;
      const shortest = Math.min(...labels.map((l) => Buffer.byteLength(l, "utf8")));
      const want = queryUnits(db, "long", ASK, 64);
      assert.equal(want.length, 64);
      // Golden: with room for a unit line, the same units as before (scores, order, rows).
      assert.deepEqual(queryUnits(db, "long", ASK, 64, ALL, { room: shortest + 12 }), want);
      assert.deepEqual(queryUnits(db, "long", ASK, 64, ALL, { room: RECALL_BUDGET_BYTES }), want);
      const w = new DatabaseSync(project.dbPath, { defensive: false });
      try { w.exec("DELETE FROM line_units_data WHERE id > 10"); } finally { w.close(); }
      let got = null;
      assert.doesNotThrow(() => { got = queryUnits(db, "long", ASK, 64, ALL, { room: shortest + 11 }); }, "recall read the unit index with no room for a unit line");
      assert.deepEqual(got, []);
      assert.deepEqual(queryUnits(db, "long", ASK, 64, ALL, { room: 0 }), []);
      // With room for the shortest possible line the ranking runs (so the broken index shows).
      assert.throws(() => queryUnits(db, "long", ASK, 64, ALL, { room: shortest + 12 }), /corrupt|malformed/i);
    } finally {
      closeDb(db);
      rmSync(root, { recursive: true, force: true });
    }
  });

  // #1504 (@Lcstyle): one bm25 pass over 713,000 matching line units took 4.3-8.9 s, past the 5 s hook limit, so the host
  // dropped the whole answer, recall rows too. The ranking stops at its `deadline` (a performance.now() time) and then
  // gives no units: a partial ranking would give lower units than the full one, so it gives none. With time left it gives
  // the same units as an unbounded ranking.
  test("#1504 recall/rank-deadline: the unit ranking stops at its deadline with no units, and with time left gives the same units", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-units-deadline-"));
    const key = "d".repeat(16);
    const project = { projectKey: key, projectDir: join(root, "projects", key), dbPath: join(root, "projects", key, "context.db"), worktree: root, agent: "claude-code" };
    const db = await openDb(project);
    try {
      const PLANTED = "walrusbeam deploy rolled back after 41 health check failures on canary-3";
      const line = (k, i) => "step " + i + " of the release pipeline on runner " + (i % 5) + " trace" + " ffff".repeat((k * 37 + i * 11) % 97);
      // 80 outputs of 1,500 units in one session, every unit a match: 120,000 matches to rank.
      for (let k = 0; k < 80; k++) {
        const units = Array.from({ length: 1500 }, (_, i) => ({ ord: i, body: k === 41 && i === 7 ? PLANTED : line(k, i) }));
        const { sourceId } = indexText(db, project, "long", "Bash:cat build" + k + ".log#toolu_" + k, units.slice(0, 20).map((u) => u.body).join("\n"), "text");
        insertUnits(db, sourceId, "long", units);
      }
      const ASK = "why did the walrusbeam deploy roll back on the release pipeline runner";
      const ALL = Number.MAX_SAFE_INTEGER;
      const median = (f) => {
        const t = [];
        for (let i = 0; i < 5; i++) { const a = performance.now(); f(); t.push(performance.now() - a); }
        return t.sort((a, b) => a - b)[2];
      };
      const want = queryUnits(db, "long", ASK, 64);
      assert.equal(want.length, 64);
      assert.equal(want[0].body, PLANTED);
      // The deadline below is a tenth of this estimate; the ratio check measures the full ranking again, next to the bounded one.
      const estimate = median(() => queryUnits(db, "long", ASK, 64));
      // Golden: a deadline that is not reached changes nothing.
      assert.deepEqual(queryUnits(db, "long", ASK, 64, ALL, { deadline: performance.now() + 60_000 }), want);
      assert.deepEqual(queryUnits(db, "long", ASK, 64, ALL, { room: RECALL_BUDGET_BYTES, deadline: performance.now() + 60_000 }), want);
      // A deadline a tenth of the way into the ranking: no units, and the call returns well before a full ranking would.
      const got = [];
      // D-CI-TIMING-PAIR-1: the two rankings alternate and each gives its lowest call, so a runner burst lands on both.
      // D-1504-DEADLINE-PAIR-1: each bounded call takes its deadline from the full ranking just before it, so the
      // deadline and the ratio come from the same runner window (a burst over the estimate moved only the deadline).
      let last = estimate;
      const { a: full, b: bounded } = pairMs(() => {
        const t = performance.now();
        queryUnits(db, "long", ASK, 64);
        last = performance.now() - t;
      }, () => { got.push(queryUnits(db, "long", ASK, 64, ALL, { deadline: performance.now() + last / 10 })); }, 5);
      assert.ok(got.every((g) => Array.isArray(g) && g.length === 0), "a ranking past its deadline gave units: " + got.map((g) => g.length).join(","));
      assert.ok(bounded < full / 2, `bounded ${bounded.toFixed(1)} ms, full ranking ${full.toFixed(1)} ms`);
      assert.deepEqual(queryUnits(db, "long", ASK, 64, ALL, { deadline: performance.now() - 1 }), []);
      // The statement stopped by the deadline leaves nothing behind: the next ranking is whole.
      assert.deepEqual(queryUnits(db, "long", ASK, 64), want);
    } finally {
      closeDb(db);
      rmSync(root, { recursive: true, force: true });
    }
  });

  // The one CI red of the test above (macOS node 24: bounded 234.9 ms, full ranking 118.4 ms; local ratio 0.18-0.22) was a
  // load burst on the bounded calls alone: the two series ran one after the other, so a burst over a few calls in a row
  // moved one median and not the other. Seam: the ratio measure (tests/_lib/timing.mjs pairMs), with calls of a known
  // cost (full 6 ms, bounded 1.5 ms: ratio 0.25, the local ratio) and a runner burst of 30 ms on 4 calls in a row, at
  // every place in the run. A correct ranking keeps its ratio under 1/2 wherever the burst lands.
  test("#1504 recall/rank-deadline measure: a load burst on 4 calls in a row does not decide the bounded/full ratio", () => {
    const red = [];
    for (let from = 0; from <= 6; from += 2) {
      let k = 0;
      const call = (ms) => () => { const i = k++; spin(ms + (i >= from && i < from + 4 ? 30 : 0)); };
      const { a: full, b: bounded } = pairMs(call(6), call(1.5), 5);
      if (!(bounded < full / 2)) red.push(`burst on calls ${from}-${from + 3}: bounded ${bounded.toFixed(1)} ms, full ranking ${full.toFixed(1)} ms`);
    }
    assert.deepEqual(red, []);
  });

  // #1544: the hook ranks up to RECALL_MAX_ROWS rows on every prompt of a compacted session. A row too large for the
  // recall block never goes out (large outputs come back as line units), yet the whole body went to BM25: 2 outputs of
  // 16 MB cost ~455 ms per prompt, and words deep in such a body changed which other rows went out. Such a row is ranked
  // on the part the recall block could hold, so the cost follows RECALL_BUDGET_BYTES, not the body size. A row that fits
  // is ranked whole, as before (GOLDEN_1505 below holds rows of 2-5 KB).
  const ASK_1544 = "why did the zebraquux migration fail with ETIMEDOUT";
  const ERR_1544 = row({ seq: 2, kind: "toolerr", tool: "Bash", key: "npm run migrate", ok: 0, exit_code: 1,
    body: "Exit code 1\nzebraquux migration failed: connect ETIMEDOUT 10.0.0.7:5432" });
  const HEAD_1544 = "Exit code 0\n" + "lexer parser token stream ".repeat(Math.ceil(16 * RECALL_BUDGET_BYTES / 26));
  const big1544 = (seq, tail) => row({ seq, kind: "cmd", tool: "Bash", key: "npm run build " + seq, body: HEAD_1544 + tail });

  test("#1544 recall/rank-bound: words past what the recall block can hold of a large row do not change the block", () => {
    // Same token count in both tails, so only the words differ: the asked words, or other words.
    const asked = "zebraquux migration ETIMEDOUT failed ".repeat(400);
    const other = "router config schema index ".repeat(400);
    const bigs = (tail) => [3, 4, 5, 6, 7, 8, 9, 10].map((seq) => big1544(seq, tail));
    const withAsked = pickRecall([...filler(), ERR_1544, ...bigs(asked)], ASK_1544, new Set());
    const withOther = pickRecall([...filler(), ERR_1544, ...bigs(other)], ASK_1544, new Set());
    const want = [RECALL_OPEN_TAG, recallLine(ERR_1544), RECALL_CLOSE_TAG].join("\n");
    assert.deepEqual({ seqs: withOther.seqs, text: withOther.text }, { seqs: [2], text: want });
    assert.deepEqual({ seqs: withAsked.seqs, text: withAsked.text }, { seqs: [2], text: want }, "the asked words deep in rows 3-10 changed the block");
  });

  test("#1544 recall/rank-cost: rows of 16 MB rank in about the time of rows of 64 KB, with the same block", () => {
    // 300 rows of a long session, the failing row, and 2 outputs too large for the recall block.
    const rows = [];
    for (let k = 0; k < 25; k++) rows.push(...filler().map((r) => ({ ...r, seq: 1000 + 100 * k + r.seq })));
    const store = (bytes) => [...rows, ERR_1544,
      ...[3, 4].map((seq) => row({ seq, kind: "cmd", tool: "Bash", key: "npm run build " + seq,
        body: "Exit code 0\n" + "router config schema index ".repeat(Math.ceil(bytes / 27)) }))];
    const huge = store(16 * 1024 * 1024);
    const small = store(64 * 1024);
    assert.equal(pickRecall(huge, ASK_1544, new Set()).text, pickRecall(small, ASK_1544, new Set()).text);
    assert.deepEqual(pickRecall(huge, ASK_1544, new Set()).seqs, [2]);
    const { a: hugeMs, b: smallMs } = pairMs(() => pickRecall(huge, ASK_1544, new Set()), () => pickRecall(small, ASK_1544, new Set()), 5);
    assert.ok(hugeMs < smallMs * 2, `2 x 16 MB rows ${hugeMs.toFixed(1)} ms, 2 x 64 KB rows ${smallMs.toFixed(1)} ms`);
  });
});

describe("ADR-0009 section 7: recall read cost (#1505)", { concurrency: CONC }, () => {
  // #1505 (@Lcstyle): readRecallRows runs on every prompt of a compacted session. The 2.2.18 query (OLD_SQL) walks the
  // table back from the newest row (SCAN events) and reads every row of this session after its compaction and every row
  // of other worktrees, bodies included, until RECALL_MAX_ROWS rows match: 4.1-7.8 s and 50-91 MB per prompt on a busy
  // 2.3 GB store. The read takes each half (this session up to its boundary, the other sessions of this worktree) from an
  // index and reads the table only for the rows it returns, with the same rows and the same recall block. A hook on a
  // store that waits for the new index (D-1457-HOOK-DEFER-3: the server open builds it) reads the same rows.
  const OLD_SQL = "SELECT * FROM events WHERE kind <> 'cost' AND ((session_id = ? AND seq <= ?) OR (worktree = ? AND session_id <> ?)) ORDER BY seq DESC LIMIT ?";
  // The events indexes of a version-10 store (2.2.18).
  const V10_EVENT_INDEXES = ["idx_events_call_id", "idx_events_cost_session_turn", "idx_events_session_kind_key_seq", "idx_events_session_kind_seq", "idx_events_session_seq_state"];
  const PLANTED_OLD = "walrusbeam migration failed on shard 7 with a lock timeout";
  const PLANTED_DECISION = "Q: what about the walrusbeam shard 7 lock? → A: pin walrusbeam to 3.2";
  const PLANTED_LIVE = "walrusbeam shard 7 rollback finished, still in the live context";
  const PLANTED_OTHER = "walrusbeam shard 7 migration notes of the feature worktree";
  const ASK = "why did the walrusbeam migration fail on shard 7";
  const WORDS = ("build test deploy cache router config schema index query table column parser lexer token stream buffer " +
    "socket client server worker queue retry timeout logger metric trace span bundle module export import package release " +
    "branch commit merge rebase review patch diff hunk lint format coverage fixture mock stub runner shell script docs").split(" ");

  function rng(seed) {
    let s = seed >>> 0;
    return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  }

  // Worktree root: prior sessions p-1, p-2 (p-1 holds PLANTED_OLD), s-slow (holds PLANTED_DECISION, compacts after phase 1,
  // then logs 1,500 more rows with PLANTED_LIVE), p-3 (a session after that compaction: still a candidate), s-none (never
  // compacts). Worktree "-feature" of the same project: b-1 with 2-5 KB bodies (PLANTED_OTHER), s-fast (compacts near the
  // end). s-new compacted with no row of its own. Cost rows on every sixth row. Fixed seed and times: same store each run.
  async function store1505() {
    const root = mkdtempSync(join(tmpdir(), "cm-1505-"));
    const key = "q".repeat(16);
    const project = {
      projectKey: key, projectDir: join(root, "projects", key), dbPath: join(root, "projects", key, "context.db"),
      worktree: root, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR",
    };
    const other = root + "-feature";
    const r = rng(1505);
    const text = (n) => Array.from({ length: n }, () => WORDS[Math.floor(r() * WORDS.length)]).join(" ");
    let at = 1_700_000_000_000;
    const db = await openDb(project);
    db.raw.exec("PRAGMA synchronous = OFF"); // setup only
    const base = (sid, worktree, turn) => ({ session_id: sid, worktree, agent: "claude-code", tool: null, key: null, path: null,
      ok: 1, exit_code: 0, bytes: 0, body: "", sandbox_bytes: 0, returned_bytes: 0, turn });
    const add = (sid, worktree, i, big) => {
      const b = base(sid, worktree, 1 + Math.floor(i / 6));
      const w = WORDS[i % WORDS.length];
      const k = i % 6;
      const row = k === 0 ? { ...b, kind: "prompt", body: text(9) }
        : k === 5 ? { ...b, kind: "cost", bytes: 100 + i }
        : k === 3 ? { ...b, kind: "edit", tool: "Edit", path: "src/" + w + ".ts" }
        : { ...b, kind: "cmd", tool: "Bash", key: canonicalKey("Bash", "npm run " + w), ok: i % 7 === 0 ? 0 : 1,
          exit_code: i % 7 === 0 ? 1 : 0, body: text(big ? 300 + Math.floor(r() * 500) : 14) };
      appendEvent(db, row, at++);
    };
    const put = (row) => appendEvent(db, row, at++);
    const run = (sid, worktree, from, n, big = false) => Array.from({ length: n }, (_, i) => () => add(sid, worktree, from + i, big));
    const spread = (...lists) => {
      const pos = lists.map(() => 0);
      for (let left = true; left;) {
        left = false;
        for (let s = 0; s < lists.length; s++) {
          if (pos[s] >= lists[s].length) continue;
          lists[s][pos[s]++]();
          left = true;
        }
      }
    };
    const maxSeq = () => Number(db.raw.prepare("SELECT MAX(seq) AS m FROM events").get().m);
    try {
      spread(run("p-1", root, 0, 120), run("p-2", root, 0, 120), run("s-slow", root, 0, 260), run("s-slow", other, 400, 6),
        run("s-none", root, 0, 80), run("b-1", other, 0, 200, true));
      put({ ...base("p-1", root, 30), kind: "cmd", tool: "Bash", key: canonicalKey("Bash", "npm run migrate"), ok: 0, exit_code: 1, body: PLANTED_OLD });
      put({ ...base("s-slow", root, 50), kind: "decision", key: "q1", body: PLANTED_DECISION });
      const slow = maxSeq();
      spread(run("s-slow", root, 260, 1500), run("b-1", other, 200, 2500, true), run("p-3", root, 0, 40), run("s-fast", other, 0, 300));
      put({ ...base("s-slow", root, 400), kind: "cmd", tool: "Bash", key: canonicalKey("Bash", "npm run rollback"), body: PLANTED_LIVE });
      put({ ...base("b-1", other, 900), kind: "cmd", tool: "Bash", key: canonicalKey("Bash", "npm run notes"), body: PLANTED_OTHER });
      const fast = maxSeq();
      spread(run("s-fast", other, 300, 20), run("b-1", other, 2700, 30, true));
      const cases = [
        { sid: "s-slow", worktree: root, boundary: slow },
        { sid: "s-fast", worktree: other, boundary: fast },
        { sid: "s-none", worktree: root, boundary: Number.MAX_SAFE_INTEGER }, // a marker from before #1394: no boundary
        { sid: "s-new", worktree: root, boundary: slow },
      ];
      return { root, project, cases };
    } finally {
      closeDb(db);
    }
  }

  // The same rows as a version-10 store: the events indexes of 2.2.18 only, user_version 10.
  function v10Copy(project, root) {
    const path = join(root, "v10.db");
    const src = new DatabaseSync(project.dbPath);
    try { src.exec("VACUUM INTO '" + path.replaceAll("'", "''") + "'"); } finally { src.close(); }
    const db = new DatabaseSync(path);
    try {
      const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'events' AND sql IS NOT NULL").all().map((x) => x.name);
      for (const n of names) if (!V10_EVENT_INDEXES.includes(n)) db.exec("DROP INDEX " + n);
      db.exec("ALTER TABLE sources DROP COLUMN chunk_lo; ALTER TABLE sources DROP COLUMN chunk_hi; PRAGMA user_version = 10");
      const left = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'events' AND sql IS NOT NULL ORDER BY name").all().map((x) => x.name);
      assert.deepEqual(left, V10_EVENT_INDEXES);
    } finally {
      db.close();
    }
    return path;
  }

  let store;
  before(async () => { store = await store1505(); });
  after(() => { if (store !== undefined) rmSync(store.root, { recursive: true, force: true }); });

  // The read cost, counted in rows and read from the plan, not ms (robust on a loaded runner). A statement whose plan on
  // events reads only an index (COVERING INDEX) reads no table row; every row a statement that reads the table returns
  // counts. The table rows read must not pass the rows readRecallRows returns, and no statement walks the whole table.
  test("#1505 the recall read takes each half from an index and reads the table only for the rows it returns", async () => {
    const db = await openDb(store.project, { readOnly: true });
    try {
      for (const c of store.cases) {
        const runs = new Map(); // sql -> rows returned
        const counted = (sql, n) => runs.set(sql, (runs.get(sql) ?? 0) + n);
        const wrapStmt = (stmt, sql) => new Proxy(stmt, {
          get(t, p) {
            if (p === "all") return (...a) => { const v = t.all(...a); counted(sql, v.length); return v; };
            if (p === "get") return (...a) => { const v = t.get(...a); counted(sql, v === undefined ? 0 : 1); return v; };
            if (p === "iterate") return function* (...a) { for (const v of t.iterate(...a)) { counted(sql, 1); yield v; } };
            const v = t[p];
            return typeof v === "function" ? v.bind(t) : v;
          },
        });
        const raw = new Proxy(db.raw, {
          get(t, p) {
            if (p === "prepare") return (sql) => wrapStmt(t.prepare(sql), sql);
            const v = t[p];
            return typeof v === "function" ? v.bind(t) : v;
          },
        });
        const got = readRecallRows({ ...db, raw }, c.sid, c.worktree, C.RECALL_MAX_ROWS, c.boundary);
        const want = db.raw.prepare(OLD_SQL).all(c.sid, c.boundary, c.worktree, c.sid, C.RECALL_MAX_ROWS);
        assert.deepEqual(got.map((x) => x.seq), want.map((x) => x.seq), c.sid + ": same rows");
        let tableRows = 0;
        const plans = [];
        for (const [sql, n] of runs) {
          const detail = db.raw.prepare("EXPLAIN QUERY PLAN " + sql).all().map((p) => p.detail);
          plans.push(sql + "\n  " + detail.join("\n  "));
          const onEvents = detail.filter((d) => d.includes(" events"));
          if (onEvents.some((d) => !d.includes("COVERING INDEX"))) tableRows += n;
        }
        const plan = plans.join("\n");
        assert.ok(!plan.split("\n").some((d) => d.includes("SCAN events") && !d.includes("COVERING INDEX")),
          c.sid + ": no walk over the table rows\n" + plan);
        assert.ok(tableRows <= got.length, c.sid + ": table rows read " + tableRows + ", rows returned " + got.length + "\n" + plan);
      }
    } finally {
      closeDb(db);
    }
  });

  // Goldens: the recall block bytes on main 227719f8 (2.2.18), as sha256 prefix and byte length.
  const GOLDEN_1505 = {
    "s-slow": "db076de8bc9acc2f:229",
    "s-fast": "3d7bcdf7c5fb3e3b:138",
    "s-none": "c044bff11a92a66b:146",
    "s-new": "c044bff11a92a66b:146",
  };
  const sha1505 = (text) => createHash("sha256").update(text, "utf8").digest("hex").slice(0, 16) + ":" + Buffer.byteLength(text, "utf8");

  test("#1505 the recall read keeps the 2.2.18 rows and recall block, on the newest store and on a version-10 store", async () => {
    const db = await openDb(store.project, { readOnly: true });
    const path10 = v10Copy(store.project, store.root);
    const raw10 = new DatabaseSync(path10, { readOnly: true });
    const db10 = { raw: raw10, projectKey: store.project.projectKey, path: path10, readOnly: true };
    const blocks = {};
    try {
      for (const c of store.cases) {
        for (const limit of [C.RECALL_MAX_ROWS, 7, 100000]) {
          const want = db.raw.prepare(OLD_SQL).all(c.sid, c.boundary, c.worktree, c.sid, limit);
          assert.deepEqual(readRecallRows(db, c.sid, c.worktree, limit, c.boundary), want, c.sid + " limit " + limit + ": newest store");
          assert.deepEqual(readRecallRows(db10, c.sid, c.worktree, limit, c.boundary), want, c.sid + " limit " + limit + ": version-10 store");
        }
        const block = pickRecall(readRecallRows(db, c.sid, c.worktree, C.RECALL_MAX_ROWS, c.boundary), ASK, new Set()).text;
        assert.equal(pickRecall(readRecallRows(db10, c.sid, c.worktree, C.RECALL_MAX_ROWS, c.boundary), ASK, new Set()).text, block, c.sid + ": same block on a version-10 store");
        if (c.sid in GOLDEN_1505) blocks[c.sid] = sha1505(block);
        if (c.sid === "s-slow") {
          assert.ok(block.includes(PLANTED_OLD) && block.includes("pin walrusbeam to 3.2"), block);
          assert.ok(!block.includes(PLANTED_LIVE) && !block.includes(PLANTED_OTHER), "rows after the boundary and of other worktrees stay out\n" + block);
        }
      }
      assert.deepEqual(blocks, GOLDEN_1505);
    } finally {
      closeDb(db);
      raw10.close();
    }
  });
});

describe("ADR-0009 section 8: decision tag, timeline and cross-session ranking in ctx_search", { concurrency: CONC }, () => {
  // Unit tests for ctx_search source:"decision" and the ctx_index "decision (user)" rename
  // (ADR-0009 §8.2-§8.4, DECISIONS-r6 D2-D4, DECISIONS-r7 R1-R4, DEVIATIONS D-M4-arch-5).
  // A decision write (hooks/decision.ts) = one kind:"decision" journal row + its body as one chunk
  // under the reserved source label "decision"; seedDecision below writes that same pair.

  function ctxAt(root, sessionId, worktree) {
    const key = "9".repeat(16);
    return {
      project: { projectKey: key, projectDir: join(root, "projects", key), dbPath: join(root, "projects", key, "context.db"), worktree: worktree ?? root, containmentRoot: root, agent: "codex", source: "env:CLAUDE_PROJECT_DIR" },
      sessionId, turn: 1, signal: new AbortController().signal,
    };
  }

  function withRoot(prefix, fn) {
    return async () => {
      const root = mkdtempSync(join(tmpdir(), prefix));
      try {
        await fn(root);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    };
  }

  async function withDb(ctx, fn) {
    const db = await openDb(ctx.project);
    try {
      return fn(db);
    } finally {
      closeDb(db);
    }
  }

  function ev(ctx, overrides) {
    return {
      session_id: ctx.sessionId, worktree: ctx.project.worktree, agent: "codex", kind: "cmd", tool: "Bash", key: null, path: null,
      ok: 1, exit_code: 0, bytes: 1, body: "b", turn: 1, sandbox_bytes: 0, returned_bytes: 0, ...overrides,
    };
  }

  // The pair a decision write leaves: journal row + one chunk under the reserved label.
  async function seedDecision(ctx, body, ts) {
    return withDb(ctx, (db) => {
      const seq = appendEvent(db, ev(ctx, { kind: "decision", tool: "AskUserQuestion", key: "Q", body }));
      const { sourceId } = indexText(db, ctx.project, ctx.sessionId, C.DECISION_SOURCE, body, "text");
      if (ts !== undefined) {
        db.raw.prepare("UPDATE events SET created_at = ? WHERE seq = ?").run(ts, seq);
        db.raw.prepare("UPDATE sources SET created_ts = ? WHERE id = ?").run(ts, sourceId);
      }
      return seq;
    });
  }

  function labelsOf(text) {
    const out = [];
    for (const line of text.split("\n")) {
      const at = line.indexOf(" #");
      if (at > 0 && !line.startsWith("Query ") && !line.startsWith("More:")) out.push(line.slice(0, at));
    }
    return out;
  }

  function sourceLabels(ctx) {
    return withDb(ctx, (db) => db.raw.prepare("SELECT label FROM sources ORDER BY id").all().map((r) => r.label));
  }

  // ---- ctx_index rename (§8.2 last rule) ----

  test("[M4] ctx_index stores a user source labelled \"decision\" as \"decision (user)\"", withRoot("cm-sd1-", async (root) => {
    const ctx = ctxAt(root, "s1");
    const out = await ctxIndex.handler({ content: "my own decision notes", source: C.DECISION_SOURCE }, ctx);
    assert.equal(out.isError, false, out.text);
    assert.ok(out.text.endsWith("from s1. Label: " + C.DECISION_USER_LABEL), out.text); // D-LABEL-HANDLE-1
    assert.equal(out.journal.key, C.DECISION_USER_LABEL);
    assert.deepEqual(await sourceLabels(ctx), [C.DECISION_USER_LABEL]);
    // Any other label is stored as given.
    await ctxIndex.handler({ content: "x", source: "decisions" }, ctx);
    assert.deepEqual(await sourceLabels(ctx), [C.DECISION_USER_LABEL, "decisions"]);
  }));

  test("[M4] ctx_index renames a file whose label is \"decision\" too (one rule for every branch)", withRoot("cm-sd2-", async (root) => {
    const ctx = ctxAt(root, "s1");
    writeFileSync(join(root, "decision"), "file body");
    const out = await ctxIndex.handler({ path: "decision" }, ctx);
    assert.equal(out.isError, false, out.text);
    assert.deepEqual(await sourceLabels(ctx), [C.DECISION_USER_LABEL]);
  }));

  // ---- relevance, source:"decision" (§8.2, D-M4-arch-5) ----

  test("[M4] source:\"decision\" finds decision rows, never a user source renamed \"decision (user)\"", withRoot("cm-sd3-", async (root) => {
    const ctx = ctxAt(root, "s1");
    await ctxIndex.handler({ content: "deploy friday user note", source: C.DECISION_SOURCE }, ctx);
    await seedDecision(ctx, "Q: Deploy now? → A: Yes");
    const out = await ctxSearch.handler({ queries: ["deploy"], source: C.DECISION_SOURCE }, ctx);
    assert.equal(out.isError, false);
    assert.deepEqual(labelsOf(out.text), [C.DECISION_SOURCE]);
    assert.ok(out.text.includes("Q: Deploy now? → A: Yes"), out.text);
    const user = await ctxSearch.handler({ queries: ["deploy"], source: C.DECISION_USER_LABEL }, ctx);
    assert.deepEqual(labelsOf(user.text), [C.DECISION_USER_LABEL]);
  }));

  test("[M4] source:\"decision\" relevance: BM25 first, equal score -> newest first (seq desc)", withRoot("cm-sd4-", async (root) => {
    const ctx = ctxAt(root, "s1");
    await seedDecision(ctx, "A: blue");
    await seedDecision(ctx, "A: red red red");
    await seedDecision(ctx, "A: green");
    const out = await ctxSearch.handler({ queries: ["A"], source: C.DECISION_SOURCE }, ctx);
    const bodies = out.text.split("\n").filter((l) => l.startsWith("decision #")).map((l) => l.slice(l.indexOf(": ") + 2));
    // "A" scores the same in each of these one-chunk rows only when lengths match; red is longest.
    assert.deepEqual(bodies.slice(0, 2), ["A: green", "A: blue"]);
    const red = await ctxSearch.handler({ queries: ["red"], source: C.DECISION_SOURCE }, ctx);
    assert.deepEqual(red.text.split("\n").filter((l) => l.startsWith("decision #")).length, 1);
  }));

  test("[M4] empty queries + source:\"decision\" returns every decision row in scope, newest first", withRoot("cm-sd5-", async (root) => {
    const mine = ctxAt(root, "s1");
    const other = ctxAt(root, "s2");
    await seedDecision(mine, "A: first");
    await seedDecision(other, "A: other session");
    await seedDecision(mine, "A: second");
    await ctxIndex.handler({ content: "not a decision", source: "note" }, mine);

    const all = await ctxSearch.handler({ queries: [], source: C.DECISION_SOURCE }, mine);
    assert.equal(all.isError, false);
    const lines = all.text.split("\n").filter((l) => l.startsWith("decision #"));
    // Current session first (#895), then newest first.
    assert.deepEqual(lines.map((l) => l.slice(l.indexOf(": ") + 2)), ["A: second", "A: first", "A: other session"]);
    assert.ok(!all.text.includes("not a decision"));

    const sess = await ctxSearch.handler({ queries: [], source: C.DECISION_SOURCE, scope: "session" }, mine);
    assert.deepEqual(sess.text.split("\n").filter((l) => l.startsWith("decision #")).length, 2);

    // A blank query string is the same listing; without source:"decision" an empty search stays empty.
    const blank = await ctxSearch.handler({ queries: [" "], source: C.DECISION_SOURCE }, mine);
    assert.equal(blank.text.split("\n").filter((l) => l.startsWith("decision #")).length, 3);
    const none = await ctxSearch.handler({ queries: [] }, mine);
    assert.ok(none.text.startsWith("No hits in scope"), none.text);
  }));

  test("[M4] empty queries + source:\"decision\" pages by offset with a More: line", withRoot("cm-sd6-", async (root) => {
    const ctx = ctxAt(root, "s1");
    for (let i = 0; i < C.SEARCH_PAGE_SIZE + 3; i++) await seedDecision(ctx, "A: option " + i);
    const p1 = await ctxSearch.handler({ queries: [], source: C.DECISION_SOURCE }, ctx);
    assert.equal(p1.text.split("\n").filter((l) => l.startsWith("decision #")).length, C.SEARCH_PAGE_SIZE);
    const more = p1.text.split("\n").find((l) => l.startsWith("More: "));
    assert.ok(more && more.includes('source:"decision"') && more.includes("offset:" + C.SEARCH_PAGE_SIZE), p1.text);
    const p2 = await ctxSearch.handler({ queries: [""], source: C.DECISION_SOURCE, offset: C.SEARCH_PAGE_SIZE }, ctx);
    assert.deepEqual(p2.text.split("\n").filter((l) => l.startsWith("decision #")).map((l) => l.slice(l.indexOf(": ") + 2)), ["A: option 2", "A: option 1", "A: option 0"]);
  }));

  test("[M4] empty queries + source:\"decision\" with no decision rows states scope and source count", withRoot("cm-sd7-", async (root) => {
    const ctx = ctxAt(root, "s1");
    const out = await ctxSearch.handler({ queries: [], source: C.DECISION_SOURCE }, ctx);
    assert.equal(out.isError, false);
    assert.equal(out.text, 'No hits in scope "worktree" across 0 source(s).');
  }));

  // ---- timeline (§8.1 rules 4-8, §8.4) ----

  test("[M4] timeline source:\"decision\" lists journal rows only, one line per decision", withRoot("cm-sd8-", async (root) => {
    const ctx = ctxAt(root, "s1");
    const s1 = await seedDecision(ctx, "Q: Ship? → A: Yes", 1000);
    const s2 = await seedDecision(ctx, "Q: Now? → A: Later", 2000);
    const out = await ctxSearch.handler({ queries: [], source: C.DECISION_SOURCE, sort: "timeline" }, ctx);
    assert.equal(out.isError, false);
    assert.deepEqual(out.text.split("\n"), [
      "[1970-01-01T00:00:01.000Z] decision #" + s1 + " Q: Ship? → A: Yes",
      "[1970-01-01T00:00:02.000Z] decision #" + s2 + " Q: Now? → A: Later",
    ]);
    // Without a source filter the reserved chunk source is still not a second timeline row.
    const all = await ctxSearch.handler({ queries: [], sort: "timeline" }, ctx);
    assert.equal(all.text.split("\n").length, 2, all.text);
  }));

  test("[M4] GP5/timeline-repeat-identical: same journal state, same merged order", withRoot("cm-sd9-", async (root) => {
    const ctx = ctxAt(root, "s1");
    await withDb(ctx, (db) => {
      for (const t of [3000, 1000, 2000, 2000]) {
        const seq = appendEvent(db, ev(ctx, { body: "t" + t }));
        db.raw.prepare("UPDATE events SET created_at = ? WHERE seq = ?").run(t, seq);
      }
      const id = ftsInsert(db, { projectKey: ctx.project.projectKey, sessionId: "s1", worktree: root, agent: "codex", kind: "content", label: "doc", bytes: 1, chunkCount: 1, createdAt: 2000 }, [{ ord: 0, text: "d", bytes: 1 }]);
      return id;
    });
    const a = await ctxSearch.handler({ queries: [], sort: "timeline" }, ctx);
    const b = await ctxSearch.handler({ queries: [], sort: "timeline" }, ctx);
    assert.equal(a.text, b.text);
    assert.equal(a.text.split("\n").length, 5);
  }));

  test("[M4] GP5/timeline-tie-by-seq: equal timestamps order by seq, not by source or insert order", withRoot("cm-sd10-", async (root) => {
    const ctx = ctxAt(root, "s1");
    const seqs = await withDb(ctx, (db) => {
      const out = [];
      for (const kind of ["edit", "decision", "cmd"]) out.push(appendEvent(db, ev(ctx, { kind, body: kind })));
      // Write the timestamps in reverse seq order: the same ms for all three.
      for (const s of out.slice().reverse()) db.raw.prepare("UPDATE events SET created_at = 5000 WHERE seq = ?").run(s);
      // A content row at the same ms sorts after every journal row.
      ftsInsert(db, { projectKey: ctx.project.projectKey, sessionId: "s1", worktree: root, agent: "codex", kind: "content", label: "aaa", bytes: 1, chunkCount: 1, createdAt: 5000 }, [{ ord: 0, text: "c", bytes: 1 }]);
      return out;
    });
    const out = await ctxSearch.handler({ queries: [], sort: "timeline" }, ctx);
    assert.deepEqual(out.text.split("\n"), [
      "[1970-01-01T00:00:05.000Z] edit #" + seqs[0] + " edit",
      "[1970-01-01T00:00:05.000Z] decision #" + seqs[1] + " decision",
      "[1970-01-01T00:00:05.000Z] cmd #" + seqs[2] + " cmd",
      "[1970-01-01T00:00:05.000Z] aaa c",
    ]);
  }));

  test("[M4] GP5/timeline-session-scope-excludes-other-sessions", withRoot("cm-sd11-", async (root) => {
    const mine = ctxAt(root, "s1");
    const other = ctxAt(root, "s2");
    await seedDecision(mine, "A: mine", 1000);
    await seedDecision(other, "A: theirs", 2000);
    await ctxIndex.handler({ content: "their note", source: "theirs" }, other);
    const sess = await ctxSearch.handler({ queries: [], sort: "timeline", scope: "session" }, mine);
    assert.ok(sess.text.includes("A: mine"));
    assert.ok(!sess.text.includes("theirs"), sess.text);
    const wt = await ctxSearch.handler({ queries: [], sort: "timeline", scope: "worktree" }, mine);
    assert.ok(wt.text.includes("A: theirs") && wt.text.includes("their note"), wt.text);
  }));

  test("[M4] GP5/timeline-offset-and-relevance-after-invalid-args", withRoot("cm-sd12-", async (root) => {
    const ctx = ctxAt(root, "s1");
    const a = await ctxSearch.handler({ queries: [], sort: "timeline", offset: 20 }, ctx);
    assert.equal(a.isError, true);
    assert.ok(a.text.startsWith("Invalid argument offset."), a.text);
    const b = await ctxSearch.handler({ queries: ["x"], after: 1700000000 }, ctx);
    assert.equal(b.isError, true);
    assert.ok(b.text.startsWith("Invalid argument after."), b.text);
    const c = await ctxSearch.handler({ queries: ["x"], sort: "relevance", after: 1700000000, source: C.DECISION_SOURCE }, ctx);
    assert.equal(c.isError, true);
  }));

  // #1354 (D-R54-SEARCH-ZERO-1): a client that sends the whole schema fills offset:0, after:0 and source:"".
  // 0 is the first page of either cursor and a blank source names no source, so the call answers as if the
  // fields were absent and finds the indexed row.
  test("[M4] GP5/explicit-zero-is-not-paging", withRoot("cm-sd12z-", async (root) => {
    const ctx = ctxAt(root, "s1");
    await ctxIndex.handler({ content: "README overview: how the project starts", source: "readme-notes" }, ctx);
    const pairs = [
      [{ queries: ["README overview"], scope: "session", sort: "timeline", offset: 0, after: 0 }, { queries: ["README overview"], scope: "session", sort: "timeline" }],
      [{ queries: ["README overview"], scope: "session", offset: 0, after: 0 }, { queries: ["README overview"], scope: "session" }],
      [{ queries: ["README overview"], source: "", offset: 0, after: 0 }, { queries: ["README overview"] }],
      [{ queries: ["README overview"], source: "  ", sort: "timeline", offset: 0, after: 0 }, { queries: ["README overview"], sort: "timeline" }],
    ];
    for (const [zero, bare] of pairs) {
      const z = await ctxSearch.handler(zero, ctx);
      const b = await ctxSearch.handler(bare, ctx);
      assert.equal(z.isError, false, JSON.stringify(zero) + " -> " + z.text);
      assert.ok(b.text.includes("README overview"), JSON.stringify(bare) + " -> " + b.text);
      assert.equal(z.text, b.text, JSON.stringify(zero));
    }
  }));

  // ---- cross-session ranking (§8.3, D4, #895; ADR-0009 §8.4 last case) ----

  test("[M4] GP5/same-session-outranks-cross-session: a fresh own-session hit beats an older higher-BM25 hit", withRoot("cm-sd13-", async (root) => {
    const mine = ctxAt(root, "s1");
    const other = ctxAt(root, "s2");
    await withDb(mine, (db) => {
      const put = (sessionId, label, text, createdAt) => ftsInsert(db, { projectKey: mine.project.projectKey, sessionId, worktree: root, agent: "codex", kind: "content", label, bytes: 1, chunkCount: 1, createdAt }, [{ ord: 0, text, bytes: Buffer.byteLength(text) }]);
      put("s2", "older-cross", "rrfterm rrfterm rrfterm", 1000);
      put("s1", "fresh-own", "rrfterm " + "pad ".repeat(30), 2000);
    });
    for (const scope of ["project", "worktree"]) {
      const out = await ctxSearch.handler({ queries: ["rrfterm"], scope }, mine);
      assert.deepEqual(labelsOf(out.text), ["fresh-own", "older-cross"], scope + ": " + out.text);
    }
    // The other session sees its own row first: the order is per caller, not per row.
    const theirs = await ctxSearch.handler({ queries: ["rrfterm"], scope: "project" }, other);
    assert.deepEqual(labelsOf(theirs.text), ["older-cross", "fresh-own"]);
  }));

  test("[M4] RRF (k = RRF_K) orders cross-session hits of one tier by fused BM25 + recency rank", withRoot("cm-sd14-", async (root) => {
    const mine = ctxAt(root, "s1");
    await withDb(mine, (db) => {
      const put = (label, text, createdAt) => ftsInsert(db, { projectKey: mine.project.projectKey, sessionId: "s2", worktree: root, agent: "codex", kind: "content", label, bytes: 1, chunkCount: 1, createdAt }, [{ ord: 0, text, bytes: Buffer.byteLength(text) }]);
      // BM25 ranks: a=1, b=2, c=3. Recency ranks: c=1, a=2, b=3.
      put("b", "fuse fuse " + "pad ".repeat(5), 1000);
      put("a", "fuse fuse fuse", 2000);
      put("c", "fuse " + "pad ".repeat(30), 3000);
    });
    // RRF: a = 1/61 + 1/62, c = 1/63 + 1/61, b = 1/62 + 1/63 -> a, c, b.
    assert.equal(C.RRF_K, 60);
    const out = await ctxSearch.handler({ queries: ["fuse"], scope: "project" }, mine);
    assert.deepEqual(labelsOf(out.text), ["a", "c", "b"]);
  }));
});

describe("ADR-0009 section 1: edit row from a Claude Code Edit/Write PostToolUse (#1456)", () => {
  // ADR-0009 §1 kind table: an `edit` row holds the Write/Edit file path and ok/fail. Claude Code's Edit and Write
  // tool_response also carries originalFile, the whole pre-edit file, which the model never sees
  // (contentNotInModelContext: true). The row body kept it: one full copy of the file per edit, 57% of a 2.2 GB DB.
  // Spawns the real hook entry with the Claude Code payload shape; one temp HOME per test.
  const ENTRY = join(import.meta.dirname, "..", "src", "entries", "hook.ts");
  const ORIGINAL = "x".repeat(200_000) + "\n";
  let root;
  before(() => { root = realpathSync(mkdtempSync(join(tmpdir(), "cm-1456-"))); });
  after(() => rmSync(root, { recursive: true, force: true }));

  function run(name, toolName, toolInput, toolResponse) {
    const home = join(root, name);
    const proj = join(home, "proj");
    mkdirSync(proj, { recursive: true });
    const payload = { session_id: "s1456-" + name, transcript_path: join(home, "t.jsonl"), cwd: proj, permission_mode: "default",
      hook_event_name: "PostToolUse", tool_name: toolName, tool_input: toolInput(proj), tool_response: toolResponse(proj), tool_use_id: "tu-" + name };
    const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: proj };
    execFileSync(process.execPath, [ENTRY, "--agent", "claude-code"], { input: JSON.stringify(payload), cwd: proj, env, encoding: "utf8" });
    const base = join(home, ".context-mode", "projects");
    const out = [];
    for (const d of readdirSync(base)) {
      const db = new DatabaseSync(join(base, d, "context.db"), { readOnly: true });
      try { out.push(...db.prepare("SELECT tool, path, ok, body FROM events WHERE kind = 'edit'").all()); } finally { db.close(); }
    }
    return { proj, rows: out };
  }

  test("#1456: an Edit row keeps path, ok and the edit fields, and stores no originalFile", () => {
    const patch = [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-x", "+y"] }];
    const { proj, rows } = run("edit", "Edit",
      (d) => ({ file_path: join(d, "big.txt"), old_string: "x", new_string: "y" }),
      (d) => ({ filePath: join(d, "big.txt"), oldString: "x", newString: "y", originalFile: ORIGINAL, structuredPatch: patch,
        userModified: false, replaceAll: false, contentNotInModelContext: true }));
    assert.equal(rows.length, 1, "one edit row per call");
    const r = rows[0];
    assert.equal(r.path, join(proj, "big.txt"));
    assert.equal(r.ok, 1);
    const body = JSON.parse(r.body);
    assert.equal("originalFile" in body, false, `originalFile is in the stored body (${Buffer.byteLength(r.body)} B)`);
    assert.equal(body.filePath, join(proj, "big.txt"));
    assert.equal(body.oldString, "x");
    assert.equal(body.newString, "y");
    assert.deepEqual(body.structuredPatch, patch);
    assert.equal(body.replaceAll, false);
    assert.ok(Buffer.byteLength(r.body) < 1000, `body is ${Buffer.byteLength(r.body)} B`);
  });

  test("#1456: a Write row keeps path, ok and the new content, and stores no originalFile", () => {
    const patch = [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ["-" + "x".repeat(10), "+new"] }];
    const { proj, rows } = run("write", "Write",
      (d) => ({ file_path: join(d, "big.txt"), content: "new\n" }),
      (d) => ({ type: "update", filePath: join(d, "big.txt"), content: "new\n", structuredPatch: patch, originalFile: ORIGINAL }));
    assert.equal(rows.length, 1, "one edit row per call");
    const r = rows[0];
    assert.equal(r.path, join(proj, "big.txt"));
    assert.equal(r.ok, 1);
    const body = JSON.parse(r.body);
    assert.equal("originalFile" in body, false, `originalFile is in the stored body (${Buffer.byteLength(r.body)} B)`);
    assert.equal(body.type, "update");
    assert.equal(body.filePath, join(proj, "big.txt"));
    assert.equal(body.content, "new\n");
    assert.deepEqual(body.structuredPatch, patch);
    assert.ok(Buffer.byteLength(r.body) < 1000, `body is ${Buffer.byteLength(r.body)} B`);
  });
});

describe("ADR-0009 section 6: the state block read is sized by the block, not by the session's bodies", { concurrency: CONC }, () => {
  // #1457: SessionStart(compact) and ctx_resume render a block of at most STATE_BUDGET bytes. The block reads prompt and
  // decision bodies only; cmd/toolerr/edit/index lines come from key, path and seq. A session with large cmd bodies
  // (captured tool output) must render the same bytes at a cost well under a read of every body in the session.
  test("#1457 ctx_resume state block: same bytes, cost well under the whole-session body read", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-1457-"));
    const key = "r".repeat(16);
    const project = {
      projectKey: key, projectDir: join(root, "projects", key), dbPath: join(root, "projects", key, "context.db"),
      worktree: root, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR",
    };
    const sid = "s-1457";
    const db = await openDb(project);
    const BIG = "x".repeat(48 * 1024); // one captured tool output
    const row = (o) => ({ session_id: sid, worktree: root, agent: "claude-code", tool: null, key: null, path: null, ok: 1,
      exit_code: 0, bytes: 0, body: "", turn: 1, sandbox_bytes: 0, returned_bytes: 0, ...o });
    let expected;
    try {
      for (let i = 0; i < 1200; i++) {
        const turn = 1 + Math.floor(i / 40);
        if (i % 40 === 0) appendEvent(db, row({ kind: "prompt", body: "fix step " + i + " of the billing export\nmore detail", turn }));
        if (i % 97 === 0) appendEvent(db, row({ kind: "decision", key: "q" + (i % 3), body: "Q: which db? → A: sqlite " + i, turn }));
        if (i % 50 === 0) appendEvent(db, row({ kind: "edit", tool: "Edit", path: "src/f" + (i % 7) + ".ts", turn }));
        if (i % 300 === 0) appendEvent(db, row({ kind: "index", tool: "ctx_index", key: "doc-" + i, turn }));
        const fail = i % 61 === 0;
        appendEvent(db, row({ kind: "cmd", tool: "Bash", key: canonicalKey("Bash", "npm test -- " + (i % 9)), ok: fail ? 0 : 1,
          exit_code: fail ? 1 : 0, body: BIG, turn }));
      }
      const rows = readSessionEvents(db, sid);
      expected = renderState(rows, rows.at(-1).turn, { sources: [], units: [] });
    } finally {
      closeDb(db);
    }
    const ctx = { project, sessionId: sid, turn: 0, signal: new AbortController().signal, protocolVersion: "2025-06-18" };
    const median = async (f) => {
      const t = [];
      for (let i = 0; i < 9; i++) { const a = performance.now(); await f(); t.push(performance.now() - a); }
      return t.sort((a, b) => a - b)[4];
    };
    const reply = await ctxResume.handler({}, ctx);
    assert.equal(reply.isError, false);
    assert.ok(reply.text.startsWith("<context_mode_state "), reply.text);
    assert.ok(Buffer.byteLength(reply.text, "utf8") <= STATE_BUDGET);
    assert.equal(reply.text, expected, "the block bytes stay the same");
    const resume = await median(() => ctxResume.handler({}, ctx));
    const ro = await openDb(project, { readOnly: true });
    let fullRead;
    try {
      fullRead = await median(() => ro.raw.prepare("SELECT * FROM events WHERE session_id = ? ORDER BY seq ASC").all(sid));
    } finally {
      closeDb(ro);
    }
    // A read of every body is the cost before #1457 (resume >= fullRead). The bound 0.5 leaves room for runner load.
    assert.ok(resume < 0.5 * fullRead, "ctx_resume " + resume.toFixed(1) + " ms vs whole-session body read " + fullRead.toFixed(1) + " ms");
    rmSync(root, { recursive: true, force: true });
  });

  // #1457 (reopened): synthetic sessions with a fixed seed. Each row mix covers one rule of the block: a failure that a
  // later row of the same key (cmd or toolerr) resolves, keys and prompts over POINTER_MIN, keyless rows, decisions that
  // repeat a key, the per-section and total caps, a session with no prompt, and foreign rows of other sessions between.
  function rng1457(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const SPECS_1457 = [
    { sid: "s-1457-mixed", seed: 1, turns: 40, perTurn: 25, cmds: 30, paths: 20, decisions: 8, fail: 0.12 },
    { sid: "s-1457-caps", seed: 2, turns: 130, perTurn: 12, cmds: 140, paths: 120, decisions: 70, fail: 0.3 },
    { sid: "s-1457-errors", seed: 3, turns: 6, perTurn: 40, cmds: 12, paths: 2, decisions: 0, fail: 0.5, onlyErrors: true },
    { sid: "s-1457-noprompt", seed: 4, turns: 20, perTurn: 10, cmds: 15, paths: 9, decisions: 3, fail: 0.2, noPrompt: true },
    { sid: "s-1457-tiny", seed: 5, turns: 1, perTurn: 3, cmds: 2, paths: 1, decisions: 1, fail: 0.5 },
  ];
  function rows1457(spec, root) {
    const r = rng1457(spec.seed);
    const pick = (n) => Math.floor(r() * n);
    const base = { session_id: spec.sid, worktree: root, agent: "claude-code", tool: null, key: null, path: null, ok: 1,
      exit_code: 0, bytes: 0, body: "", sandbox_bytes: 0, returned_bytes: 0 };
    const cmdKey = (i) => canonicalKey("Bash", i % 11 === 0 ? "node scripts/run.mjs --case " + i + " " + "--flag ".repeat(120)
      : "npm test -- part " + i + (i % 5 === 0 ? " && echo 'é ünïcode'" : ""));
    const out = [];
    for (let turn = 1; turn <= spec.turns; turn++) {
      if (!spec.noPrompt) {
        const n = pick(4);
        const body = n === 0 ? "\n\n  fix the billing export, step " + turn + "\nsecond line"
          : n === 1 ? "Rapor çıktısını düzelt " + turn + " — 日本語"
          : n === 2 ? "long ask " + turn + " " + "word ".repeat(150) : "ask " + turn;
        out.push({ ...base, kind: "prompt", body, turn });
      }
      out.push({ ...base, kind: "cost", turn, bytes: 100 + turn });
      for (let j = 0; j < spec.perTurn; j++) {
        const x = r();
        if (spec.onlyErrors || x < 0.55) {
          const i = pick(spec.cmds);
          const fail = r() < spec.fail;
          const tool = spec.onlyErrors && r() < 0.3 ? "Read" : "Bash";
          const kind = tool === "Read" ? "toolerr" : "cmd";
          const key = r() < 0.03 ? null : cmdKey(i);
          out.push({ ...base, kind, tool, key, ok: fail ? 0 : 1, exit_code: fail ? 1 : 0,
            body: r() < 0.15 ? "out ".repeat(2048) : "ok " + i, bytes: 10, turn });
        } else if (x < 0.8) {
          out.push({ ...base, kind: "edit", tool: "Edit", path: r() < 0.02 ? null : "src/m" + pick(spec.paths) + ".ts", turn });
        } else if (x < 0.88 && spec.decisions > 0) {
          const k = pick(spec.decisions);
          out.push({ ...base, kind: "decision", key: k % 4 === 0 ? null : "q" + k,
            body: k % 9 === 8 ? "" : "Q: which store for part " + k + "? → A: sqlite " + turn, turn });
        } else if (x < 0.92) {
          out.push({ ...base, kind: "index", tool: "ctx_index", key: r() < 0.1 ? null : "doc-" + pick(40), turn });
        } else {
          const fail = r() < 0.5;
          out.push({ ...base, kind: "toolerr", tool: "Read", key: "Read: src/m" + pick(spec.paths) + ".ts", ok: fail ? 0 : 1, turn });
        }
      }
    }
    return out;
  }
  async function store1457(name, specs) {
    const root = mkdtempSync(join(tmpdir(), "cm-1457-" + name + "-"));
    const key = "s".repeat(16);
    const project = {
      projectKey: key, projectDir: join(root, "projects", key), dbPath: join(root, "projects", key, "context.db"),
      worktree: root, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR",
    };
    const db = await openDb(project);
    db.raw.exec("PRAGMA synchronous = OFF"); // setup only: a few thousand one-row commits without a disk flush each
    try {
      const lists = specs.map((s) => rows1457(s, root));
      const foreign = rows1457({ sid: "s-1457-other", seed: 99, turns: 30, perTurn: 20, cmds: 30, paths: 20, decisions: 8, fail: 0.2 }, root);
      lists.push(foreign);
      // Interleave the sessions row by row, so one session's rows are spread over the table as on a busy store.
      const at = lists.map(() => 0);
      for (let left = true; left;) {
        left = false;
        for (let s = 0; s < lists.length; s++) {
          if (at[s] >= lists[s].length) continue;
          appendEvent(db, lists[s][at[s]++]);
          left = true;
        }
      }
    } finally {
      closeDb(db);
    }
    return { root, project };
  }
  const sha1457 = (text) => createHash("sha256").update(text, "utf8").digest("hex").slice(0, 16) + ":" + Buffer.byteLength(text, "utf8");

  // Goldens: the block bytes on main 68eb7fcd (before the #1457 read change), as sha256 prefix and byte length. The compact
  // block is the SessionStart(compact) text (dispatch compactText: renderState(readStateRows, ev.turn ?? 0, prefix)).
  const GOLDEN_1457 = {
    "compact s-1457-mixed": "3d9977febde6b6c4:2042",
    "compact s-1457-caps": "7f8abfa944b98863:2046",
    "compact s-1457-errors": "96259009c51f01a1:664",
    "compact s-1457-noprompt": "8e5f6a32124d923e:980",
    "compact s-1457-tiny": "e88e33b6c8b29ea9:247",
    "compact s-1457-none": "ffd46f55f63f9633:147",
    "resume s-1457-mixed": "f6c6955c778e84ab:2048",
    "resume s-1457-caps": "b311703f686eca71:2044",
    "resume s-1457-errors": "be459e37a7de0e5d:508",
    "resume s-1457-noprompt": "cca3b4770f534a14:941",
    "resume s-1457-tiny": "c0e20e4b1b063e9b:169",
  };

  test("#1457 the state block keeps the same bytes on several sessions (SessionStart(compact) and ctx_resume)", async () => {
    const { root, project } = await store1457("golden", SPECS_1457);
    const prefix = getAdapter("claude-code").toolNamePrefix;
    const got = {};
    try {
      const db = await openDb(project, { readOnly: true });
      try {
        for (const sid of [...SPECS_1457.map((s) => s.sid), "s-1457-none"]) {
          const block = renderState(readStateRows(db, sid), 0, undefined, prefix);
          assert.equal(block, renderState(readSessionEvents(db, sid), 0, undefined, prefix), sid + ": same block as the whole-row read");
          got["compact " + sid] = sha1457(block);
        }
      } finally {
        closeDb(db);
      }
      for (const s of SPECS_1457) {
        const ctx = { project, sessionId: s.sid, turn: 0, signal: new AbortController().signal, protocolVersion: "2025-06-18" };
        const reply = await ctxResume.handler({}, ctx);
        assert.equal(reply.isError, false);
        got["resume " + s.sid] = sha1457(reply.text);
      }
      assert.deepEqual(got, GOLDEN_1457);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // The read cost, counted in rows, not ms (robust on a loaded runner). The block needs, from the table: prompt, decision and
  // index rows, failing cmd/toolerr rows, one lookup per failing key, one row per edited path and the newest row. Every
  // other row (a passing command, a repeat edit) can come from one index read in seq order. A statement whose plan reads
  // only a covering index costs no table row; every row a statement that reads the table returns counts.
  test("#1457 the state read touches only the table rows the block needs, with no sort step", async () => {
    const spec = { sid: "s-1457-guard", seed: 7, turns: 60, perTurn: 50, cmds: 40, paths: 8, decisions: 6, fail: 0.04 };
    const { root, project } = await store1457("guard", [spec]);
    try {
      const db = await openDb(project, { readOnly: true });
      try {
        const all = readSessionEvents(db, spec.sid);
        const failing = all.filter((r) => (r.kind === "cmd" || r.kind === "toolerr") && r.ok !== 1);
        const need = all.filter((r) => r.kind === "prompt" || r.kind === "decision" || r.kind === "index").length
          + failing.length + new Set(failing.map((r) => r.key)).size
          + new Set(all.filter((r) => r.kind === "edit").map((r) => r.path)).size + 1;
        assert.ok(need * 4 < all.length, "the session is mostly rows the block does not need: " + need + " of " + all.length);

        const runs = new Map(); // sql -> rows returned over all runs
        const counted = (sql, n) => runs.set(sql, (runs.get(sql) ?? 0) + n);
        const wrapStmt = (stmt, sql) => new Proxy(stmt, {
          get(t, p) {
            if (p === "all") return (...a) => { const v = t.all(...a); counted(sql, v.length); return v; };
            if (p === "get") return (...a) => { const v = t.get(...a); counted(sql, v === undefined ? 0 : 1); return v; };
            if (p === "iterate") return function* (...a) { for (const v of t.iterate(...a)) { counted(sql, 1); yield v; } };
            const v = t[p];
            return typeof v === "function" ? v.bind(t) : v;
          },
        });
        const raw = new Proxy(db.raw, {
          get(t, p) {
            if (p === "prepare") return (sql) => wrapStmt(t.prepare(sql), sql);
            const v = t[p];
            return typeof v === "function" ? v.bind(t) : v;
          },
        });
        const block = renderState(readStateRows({ ...db, raw }, spec.sid), 0);
        assert.equal(block, renderState(all, 0), "same block");

        let tableRows = 0;
        const plans = [];
        for (const [sql, n] of runs) {
          const detail = db.raw.prepare("EXPLAIN QUERY PLAN " + sql).all().map((p) => p.detail);
          plans.push(sql + "\n  " + detail.join("\n  "));
          const onEvents = detail.filter((d) => d.includes(" events"));
          if (onEvents.some((d) => !d.includes("COVERING INDEX"))) tableRows += n;
        }
        const plan = plans.join("\n");
        assert.ok(!plan.includes("TEMP B-TREE"), "no sort step: the read walks one index in seq order\n" + plan);
        assert.ok(!plan.includes("SCAN events"), "no scan of the whole table or index\n" + plan);
        assert.ok(tableRows <= need, "table rows read " + tableRows + ", the block needs at most " + need + " (session " + all.length + ")\n" + plan);
      } finally {
        closeDb(db);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
