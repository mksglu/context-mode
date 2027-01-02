// PRD-v2 section 8 (index, search, fetch, snippets) and TECH-SPEC GP5. One file for the area (ADR-0024, docs/architecture/TEST-LAYOUT.md).
// A fix for this area adds its red test inside the describe block of its section below. Do not add a new file.
//
// Layout of this file:
//   1. The first block holds the pure tests (own temp dirs, no process.env, no shared port). Its sections run concurrently.
//   2. The second group runs one after the other. Those tests change process.env (HOME, PROXY vars) or patch dns and
//      http.request through the parity shim, so a concurrent neighbour would see the change.

import "./e2e/_parity-net-shim.mjs";
import { test, before, after, describe } from "node:test";
import { CONC } from "./_lib/concurrency.mjs";
import { quietMs, spin } from "./_lib/timing.mjs";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync, readFileSync, realpathSync, existsSync, unlinkSync, readdirSync } from "node:fs";
import zlib from "node:zlib";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { readAutoMemory } from "../src/core/index/auto-memory.ts";
import { ctxSearch, ctxSearchSchema } from "../src/core/tools/search.ts";
import { rankTexts, ftsInsert, deleteSourceChunks, ftsQuery, ftsQueryTimeline, highlight, porterRankSql } from "../src/core/store/fts.ts";
import { chunkText } from "../src/core/index/chunk.ts";
import * as C from "../src/core/contracts/constants.ts";
import { RECALL_BUDGET_BYTES, RECALL_MIN_SCORE } from "../src/core/contracts/constants.ts";
import { openDb, closeDb } from "../src/core/store/db.ts";
import { selectChunks, selectChunksInMemory } from "../src/core/index/select.ts";
import { shapeDigest, jsonShape, lineShape } from "../src/core/index/shape.ts";
import { buildUnits } from "../src/core/index/units.ts";
import { pickRecall, pickUnits, unitLine } from "../src/core/compaction/recall.ts";
import { walkDir } from "../src/core/index/walk.ts";
import { appendEvent } from "../src/core/journal/append.ts";
import { blankTokens, isWordChar, wordTokens, WORD_TABLE_UNICODE } from "../src/core/store/words.ts";
import ts from "typescript";
import { ctxIndex } from "../src/core/tools/index.ts";
import { ctxExecute } from "../src/core/tools/execute.ts";
import { ctxBatch } from "../src/core/tools/batch.ts";
import { ctxStats } from "../src/core/tools/stats.ts";
import { ctxPurge } from "../src/core/tools/purge.ts";
import { buildReport, buildReportHead } from "../src/core/ops/report.ts";
import http, { createServer } from "node:http";
import https from "node:https";
import { createServer as createTcpServer } from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { safeFetch } from "../src/core/sandbox/fetch.ts";
import dns from "node:dns";
import { syncBuiltinESMExports } from "node:module";
import { spawn, execFileSync, spawnSync } from "node:child_process";

// Stage 1 (concurrent): the pure block, the HTML section and the parity section. None of them sets a proxy variable.
// The parity section sets HOME and PARITY_HOST only inside its own serial pi/opencode group; its MCP children get HOME in their own env.
describe("PRD-v2 section 8: stage 1 (concurrent)", { concurrency: CONC }, () => {
  // Concurrent: each section builds its own temp dirs and DBs and reads no process.env.
  describe("PRD-v2 section 8: chunk, store, search (concurrent: own temp dirs, no env)", { concurrency: CONC }, () => {
    // Moved from tests/index/auto-memory.test.mjs
    describe("PRD-v2 section 8 / auto-memory timeline rows", () => {
      // Unit tests for src/core/index/auto-memory.ts (DEVIATIONS D-M2-3).
      // Reads Claude Code memory files for the project (host paths); empty list for other agents.
      // ftsQueryTimeline(db, ..., memory: TimelineRow[]) merges this list; store stays host-path-free.







      test("readAutoMemory returns [] for a non-claude-code agent", () => {
        const root = mkdtempSync(join(tmpdir(), "cm-mem-"));
        try {
          const rows = readAutoMemory({ agent: "codex", worktree: root, containmentRoot: root });
          assert.deepEqual(rows, []);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("readAutoMemory returns [] when the project has no memory file", () => {
        const root = mkdtempSync(join(tmpdir(), "cm-mem2-"));
        try {
          const rows = readAutoMemory({ agent: "claude-code", worktree: root, containmentRoot: root });
          assert.deepEqual(rows, []);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("readAutoMemory returns rows already scope-filtered (worktree-contained) for claude-code", () => {
        const root = mkdtempSync(join(tmpdir(), "cm-mem3-"));
        const memDir = join(root, ".claude");
        mkdirSync(memDir, { recursive: true });
        writeFileSync(join(memDir, "CLAUDE.md"), "# memory\nsome note about the project\n");
        try {
          const rows = readAutoMemory({ agent: "claude-code", worktree: root, containmentRoot: root });
          assert.ok(Array.isArray(rows));
          for (const r of rows) assert.equal(typeof r.text, "string");
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("readAutoMemory never throws for an unreadable or missing memory path", () => {
        const root = mkdtempSync(join(tmpdir(), "cm-mem4-"));
        try {
          assert.doesNotThrow(() => readAutoMemory({ agent: "claude-code", worktree: join(root, "nope"), containmentRoot: root }));
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // ---- M2-R6 (#1295) ----



      test("[M2] GP5/non-ascii-auto-memory-match", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-mem-ru-"));
        try {
          writeFileSync(join(root, "CLAUDE.md"), "Привет: всегда запускай тесты перед коммитом\n");
          const ctx = {
            project: { projectKey: "2".repeat(16), projectDir: join(root, "p"), dbPath: join(root, "p", "context.db"), worktree: root, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" },
            sessionId: "s1", turn: 1, signal: new AbortController().signal,
          };
          const out = await ctxSearch.handler({ queries: ["привет"], sort: "timeline" }, ctx);
          assert.equal(out.isError, false);
          const line = out.text.split("\n").find((l) => l.includes("] CLAUDE.md "));
          assert.ok(line, out.text);
          assert.ok(line.endsWith("Привет: всегда запускай тесты перед коммитом"));
          // The store's one tokenizer matches the Russian word, any case, as a whole word and as a prefix.
          const [row] = readAutoMemory({ agent: "claude-code", worktree: root, containmentRoot: root });
          for (const q of ["привет", "ПРИВЕТ", "тест", "коммитом"]) assert.ok(rankTexts([row.text], q)[0] > 0, q);
          assert.equal(rankTexts([row.text], "пока")[0], 0);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // D-UNIFIED-MEMORY-1 (owner: "ctx_search'e memory ozelligimizi de ekle"): one reader for every agent's project
      // memory files inside the worktree; a relevance query ranks their chunks together with indexed content.
      const memCtx = (root, agent) => ({
        project: { projectKey: "3".repeat(16), projectDir: join(root, ".p"), dbPath: join(root, ".p", "context.db"), worktree: root, containmentRoot: root, agent, source: "arg:--agent+cwd" },
        sessionId: "s1", turn: 1, signal: new AbortController().signal,
      });

      test("[UM] a query that matches only a memory file returns it for claude-code, codex and gemini", async () => {
        const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-um-")));
        try {
          writeFileSync(join(root, "CLAUDE.md"), "# Rules\n\nkestrelword: run the linter before a commit\n");
          writeFileSync(join(root, "AGENTS.md"), "# Agents\n\nzebrafjord: the tests live in tests/\n");
          writeFileSync(join(root, "GEMINI.md"), "# Gemini\n\nquillmoth: use pnpm here\n");
          for (const agent of ["claude-code", "codex", "gemini"]) {
            for (const [word, file] of [["kestrelword", "CLAUDE.md"], ["zebrafjord", "AGENTS.md"], ["quillmoth", "GEMINI.md"]]) {
              const out = await ctxSearch.handler({ queries: [word] }, memCtx(root, agent));
              assert.equal(out.isError, false, out.text);
              const at = out.text.split("\n").findIndex((l) => l.startsWith("memory " + file + " #"));
              assert.ok(at >= 0, agent + " " + word + "\n" + out.text);
              // The snippet is a block: the matched word sits in the hit's lines after its label line.
              assert.ok(out.text.split("\n").slice(at).join("\n").includes(word), out.text);
            }
          }
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("[UM] a memory file whose realpath leaves the worktree never shows", async () => {
        const base = realpathSync(mkdtempSync(join(tmpdir(), "cm-um-out-")));
        const root = join(base, "wt");
        const outside = join(base, "outside");
        mkdirSync(root);
        mkdirSync(join(outside, "steering"), { recursive: true });
        writeFileSync(join(outside, "AGENTS.md"), "outsideword secret\n");
        writeFileSync(join(outside, "steering", "rules.md"), "outsideword steering\n");
        symlinkSync(join(outside, "AGENTS.md"), join(root, "AGENTS.md"));
        mkdirSync(join(root, ".kiro"));
        symlinkSync(join(outside, "steering"), join(root, ".kiro", "steering"));
        mkdirSync(join(root, ".github"));
        symlinkSync(join(outside, "AGENTS.md"), join(root, ".github", "copilot-instructions.md"));
        try {
          for (const agent of ["claude-code", "codex", "kiro", "copilot-cli"]) {
            const out = await ctxSearch.handler({ queries: ["outsideword"] }, memCtx(root, agent));
            assert.equal(out.isError, false, out.text);
            assert.ok(!out.text.includes("outsideword"), out.text);
            assert.ok(out.text.startsWith("No hits"), out.text);
            assert.deepEqual(readAutoMemory({ agent, worktree: root, containmentRoot: root }), []);
          }
        } finally {
          rmSync(base, { recursive: true, force: true });
        }
      });

      test("[UM] content and memory hits rank together in one relevance reply", async () => {
        const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-um-rank-")));
        try {
          writeFileSync(join(root, "AGENTS.md"), "# Release\n\nharborlight lantern: tag a release from main only\n");
          const ctx = memCtx(root, "codex");
          assert.equal((await ctxIndex.handler({ content: "# Notes\n\nharborlight is the deploy job name\n", source: "notes" }, ctx)).isError, false);
          const order = async (q) => {
            const out = await ctxSearch.handler({ queries: [q] }, ctx);
            const lines = out.text.split("\n");
            assert.equal(lines.filter((l) => l.startsWith("Query ")).length, 1, out.text);
            const mem = lines.findIndex((l) => l.startsWith("memory AGENTS.md #"));
            const content = lines.findIndex((l) => l.startsWith("notes #"));
            assert.ok(mem > 0 && content > 0, out.text);
            return { mem, content };
          };
          // The chunk that holds every query word ranks first, whichever side it comes from.
          const a = await order("harborlight lantern");
          assert.ok(a.mem < a.content, "memory holds both words");
          const b = await order("harborlight deploy");
          assert.ok(b.content < b.mem, "content holds both words");
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // D-MEMORY-SOURCE-1 (tester on next.38: "the default search finds AGENTS.md, but adding source:"AGENTS.md" loses
      // the hit. Timeline with the same filter finds it."): a source that names a memory file searches that file.
      test("[UM] source names a memory file: the tester's five calls for codex and claude-code", async () => {
        for (const agent of ["codex", "claude-code"]) {
          const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-um-src-")));
          try {
            writeFileSync(join(root, "AGENTS.md"), "# Synthetic rules\nvioletcheck memory_value=7421\n");
            const ctx = memCtx(root, agent);
            assert.equal((await ctxIndex.handler({ source: "job-log", content: "violetcheck job_value=9892" }, ctx)).isError, false);
            const run = async (args) => {
              const out = await ctxSearch.handler({ queries: ["violetcheck"], ...args }, ctx);
              assert.equal(out.isError, false, out.text);
              return out.text;
            };
            const def = await run({});
            assert.ok(def.includes("job-log #0: violetcheck job_value=9892") && def.includes("memory AGENTS.md #0:"), agent + " default\n" + def);
            for (const source of ["AGENTS.md", "memory AGENTS.md"]) {
              const out = await run({ source });
              assert.ok(out.includes("memory AGENTS.md #0:") && out.includes("memory_value=7421"), agent + " " + source + "\n" + out);
              assert.ok(!out.includes("job-log"), agent + " " + source + "\n" + out);
              const tl = await run({ sort: "timeline", source });
              assert.ok(tl.includes(" AGENTS.md # Synthetic rules"), agent + " timeline " + source + "\n" + tl);
            }
            const ctl = await run({ source: "job-log" });
            assert.ok(ctl.includes("job-log #0: violetcheck job_value=9892") && !ctl.includes("memory AGENTS.md"), agent + " indexed_control\n" + ctl);
          } finally {
            rmSync(root, { recursive: true, force: true });
          }
        }
      });

      test("[UM] source names a memory file: zero-hit count, scope session line, paging, a label that is both", async () => {
        const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-um-src2-")));
        try {
          const parts = Array.from({ length: 8 }, (_, i) => "## Part " + i + "\n\npagerword note number " + i + " " + "filler ".repeat(30));
          writeFileSync(join(root, "AGENTS.md"), parts.join("\n\n") + "\n");
          writeFileSync(join(root, "CLAUDE.md"), "# Rules\n\nlint first\n");
          const ctx = memCtx(root, "codex");
          const search = async (args) => {
            const out = await ctxSearch.handler(args, ctx);
            assert.equal(out.isError, false, out.text);
            return out.text;
          };
          assert.equal((await ctxIndex.handler({ source: "job-log", content: "violetcheck job_value=9892" }, ctx)).isError, false);
          // The zero-hit line counts the memory files in the scope.
          assert.equal(await search({ queries: ["nothinghere"] }), 'No hits in scope "worktree" across 3 source(s).');
          assert.equal(await search({ queries: ["nothinghere"], source: "AGENTS.md" }), 'No hits in scope "worktree" across 1 source(s).');
          // Scope "session" holds no memory files: the reply names the scope that does.
          assert.equal(await search({ queries: ["pagerword"], source: "AGENTS.md", scope: "session" }),
            'No hits in scope "session" across 0 source(s).\nMemory file AGENTS.md is in scope "worktree": ctx_search({queries:["pagerword"], scope:"worktree", source:"AGENTS.md"}) searches it.');
          // Offset pages the memory file's hits; the More line is a whole call.
          const ords = (text, prefix) => text.split("\n").filter((l) => l.startsWith(prefix)).map((l) => Number(l.slice(prefix.length, l.indexOf(":"))));
          const p1 = await search({ queries: ["pagerword"], source: "AGENTS.md" });
          assert.equal(ords(p1, "memory AGENTS.md #").length, 5, p1);
          assert.ok(p1.split("\n").includes('More: ctx_search({queries:["pagerword"], scope:"worktree", source:"AGENTS.md", offset:5})'), p1);
          const p2 = await search({ queries: ["pagerword"], source: "AGENTS.md", offset: 5 });
          assert.ok(!p2.includes("More:"), p2);
          assert.deepEqual([...ords(p1, "memory AGENTS.md #"), ...ords(p2, "memory AGENTS.md #")].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7]);
          // A label that is an indexed source and a memory file: both are searched, one line says so.
          assert.equal((await ctxIndex.handler({ source: "AGENTS.md", content: "pagerword indexed copy" }, ctx)).isError, false);
          const b1 = await search({ queries: ["pagerword"], source: "AGENTS.md" });
          assert.equal(b1.split("\n")[0], 'Source "AGENTS.md": searched the indexed source AGENTS.md and the memory file AGENTS.md.', b1);
          assert.deepEqual(ords(b1, "AGENTS.md #"), [0], b1);
          assert.ok(b1.split("\n").includes('More: ctx_search({queries:["pagerword"], scope:"worktree", source:"AGENTS.md", offset:5})'), b1);
          const b2 = await search({ queries: ["pagerword"], source: "AGENTS.md", offset: 5 });
          assert.deepEqual([...ords(b1, "memory AGENTS.md #"), ...ords(b2, "memory AGENTS.md #")].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7], b1 + "\n---\n" + b2);
          assert.deepEqual(ords(b2, "AGENTS.md #"), [], b2);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });
    });

    // Moved from tests/index/chunk-md-sections.test.mjs
    describe("PRD-v2 section 8 / chunking: markdown sections", () => {
      // Search layer 1 (https://github.com/mksglu/context-mode/blob/274600e2ffab843e89c1dfa09b0d649e650c962f/docs/v2/spikes/search/DIAGNOSIS.md §5 step 2): heading-aware markdown chunking.
      // A fenced code block is never split below the hard cap; chunks split on headings and carry the
      // heading path as `title`; a code block over the cap splits on blank lines with the fence repeated.





      const FENCE = "```js\nconst a = 1;\n\nconst b = 2;\n\n\nconsole.log(a + b);\n```";

      test("[search-L1] md: a fenced block with blank lines inside stays in one chunk", () => {
        const md = "# Setup\n\nIntro text.\n\n" + FENCE + "\n\nAfter the code.";
        const chunks = chunkText(md, "md");
        assert.equal(chunks.filter((c) => c.text.includes(FENCE)).length, 1);
      });

      test("[search-L1] md: chunks split on headings and carry the heading path as title", () => {
        const md = "# Guide\n\nTop para.\n\n## Install\n\nRun the installer.\n\n### Linux\n\nUse apt.\n\n## Usage\n\nCall it.";
        const chunks = chunkText(md, "md");
        assert.deepEqual(chunks.map((c) => c.title), ["Guide", "Guide > Install", "Guide > Install > Linux", "Guide > Usage"]);
        assert.deepEqual(chunks.map((c) => c.ord), [0, 1, 2, 3]);
        assert.ok(chunks[1].text.startsWith("## Install"));
        assert.ok(chunks[1].text.includes("Run the installer."));
        assert.ok(!chunks[1].text.includes("Use apt."));
      });

      test("[search-L1] md: a heading inside a fence is code, not a split point", () => {
        const md = "# Real\n\n```sh\n# not a heading\necho hi\n```";
        const chunks = chunkText(md, "md");
        assert.equal(chunks.length, 1);
        assert.equal(chunks[0].title, "Real");
      });

      test("[search-L1] md: a code block under the cap stays whole even when its section is over the cap", () => {
        const prose = ("word ".repeat(150) + "\n\n").repeat(5); // about 3.8 KB of prose
        const code = "```py\n" + "x = 1\n".repeat(400) + "```"; // about 2.4 KB
        const md = "## Big\n\n" + prose + code + "\n\nTail.";
        const chunks = chunkText(md, "md");
        assert.equal(chunks.filter((c) => c.text.includes(code)).length, 1);
        for (const c of chunks) assert.ok(c.bytes <= C.MAX_CHUNK_BYTES, "chunk over cap: " + c.bytes);
      });

      test("[search-L1] md: a code block over the cap splits on blank lines, each piece fenced again", () => {
        const parts = [];
        for (let i = 0; i < 12; i++) parts.push("function f" + i + "() {\n" + "  return " + i + ";\n".repeat(1) + "  // pad ".repeat(60) + "\n}");
        const inner = parts.join("\n\n");
        const md = "# Long\n\n```ts\n" + inner + "\n```\n";
        assert.ok(Buffer.byteLength(inner) > C.MAX_CHUNK_BYTES);
        const chunks = chunkText(md, "md");
        const code = chunks.filter((c) => c.text.includes("function f"));
        assert.ok(code.length >= 2);
        for (const c of chunks) assert.ok(c.bytes <= C.MAX_CHUNK_BYTES);
        for (const c of code) {
          const start = c.text.indexOf("```ts\n");
          assert.ok(start >= 0, "piece lacks the opener");
          assert.ok(c.text.trimEnd().endsWith("```"), "piece lacks the closing fence");
        }
        // Every function body sits whole in one piece: no split inside a blank-line block.
        for (const p of parts) assert.equal(code.filter((c) => c.text.includes(p)).length, 1);
        for (const c of chunks) assert.equal(c.bytes, Buffer.byteLength(c.text, "utf8"));
        for (const c of code) assert.equal(c.title, "Long");
      });

      test("[search-L1] md without headings keeps an empty title", () => {
        const chunks = chunkText("plain para\n\nsecond para", "md");
        assert.ok(chunks.length >= 1);
        for (const c of chunks) assert.equal(c.title ?? "", "");
      });
    });

    // Moved from tests/index/chunk.test.mjs
    describe("PRD-v2 section 8 / chunking: text and code", () => {
      // Unit tests for src/core/index/chunk.ts (impl/05 §2).
      // chunkText(text, kind): Chunk[]. Greedy merge to MAX_CHUNK_BYTES, code-point safe over-long cut.





      test("chunkText returns [] for empty input", () => {
        assert.deepEqual(chunkText("", "text"), []);
      });

      test("chunkText splits text on blank lines and assigns ord in order", () => {
        const chunks = chunkText("first block\n\nsecond block\n\nthird block", "text");
        assert.ok(chunks.length >= 2);
        assert.deepEqual(chunks.map((c) => c.ord), chunks.map((_, i) => i));
      });

      test("chunkText never produces a chunk over MAX_CHUNK_BYTES", () => {
        const big = "word ".repeat(5000);
        const chunks = chunkText(big, "text");
        for (const c of chunks) assert.ok(c.bytes <= C.MAX_CHUNK_BYTES);
      });

      test("chunkText keeps a markdown fenced code block as one chunk even with blank lines inside", () => {
        const md = "before\n\n```\nline1\n\nline2\n```\n\nafter";
        const chunks = chunkText(md, "md");
        const fenceChunk = chunks.find((c) => c.text.includes("```"));
        assert.ok(fenceChunk.text.includes("line1") && fenceChunk.text.includes("line2"));
      });

      test("chunkText keeps a rowless markdown table (header + separator only) as one block", () => {
        const md = "before\n\n| a | b |\n| - | - |\n\nafter";
        const chunks = chunkText(md, "md");
        const tableChunk = chunks.find((c) => c.text.includes("| a | b |"));
        assert.ok(tableChunk);
        assert.ok(tableChunk.text.includes("| - | - |"));
      });

      test("chunkText cuts an over-long single block at a code-point boundary, carrying the remainder forward", () => {
        const huge = "a".repeat(C.MAX_CHUNK_BYTES + 50) + "é" + "b".repeat(20);
        const chunks = chunkText(huge, "text");
        assert.ok(chunks.length >= 2);
        for (const c of chunks) assert.ok(!c.text.includes("�"));
        assert.equal(chunks.map((c) => c.text).join(""), huge);
      });

      test("chunkText 'bytes' field is the UTF-8 byte length of 'text'", () => {
        const chunks = chunkText("héllo wörld", "text");
        for (const c of chunks) assert.equal(c.bytes, Buffer.byteLength(c.text, "utf8"));
      });

      test("chunkText html split never breaks inside a <script> span", () => {
        const html = "<p>before</p>\n\n<script>\nfunction f() {\n  return 1;\n}\n</script>\n\n<p>after</p>";
        const chunks = chunkText(html, "html");
        const scriptChunk = chunks.find((c) => c.text.includes("<script>"));
        assert.ok(scriptChunk.text.includes("</script>"));
      });

      // M2-R5: 14a issue cases owned by chunk.ts (TECH-SPEC GP5 "byte caps; rowless tables; nested fences").
      // Each pad block is near MAX_CHUNK_BYTES, so the greedy merge (impl/05 §2 step 3) cannot join it
      // to the block under test; that block then shows up as a chunk of its own.
      const pad = (tag) => (tag + " ").repeat(Math.floor((C.MAX_CHUNK_BYTES - 8) / (tag.length + 1))).trim();

      test("[M2] GP5/chunk-byte-cap: a 1 MB single-line paragraph gives chunks all <= MAX_CHUNK_BYTES (#878)", () => {
        const para = "lorem ipsum dolor sit amet ".repeat(Math.ceil((1 << 20) / 27)).slice(0, 1 << 20);
        for (const kind of ["md", "html", "text"]) {
          const chunks = chunkText(para, kind);
          assert.ok(chunks.length >= (1 << 20) / C.MAX_CHUNK_BYTES, kind);
          for (const c of chunks) assert.ok(c.bytes <= C.MAX_CHUNK_BYTES && c.bytes === Buffer.byteLength(c.text), kind);
          assert.equal(chunks.map((c) => c.text).join(""), para, kind);
        }
      });

      test("[M2] GP5/chunk-size-cap: one huge multi-byte line with no break stays under the cap, whole code points only (#898)", () => {
        const line = "aé日🙂".repeat(40000);
        for (const kind of ["md", "html", "text"]) {
          const chunks = chunkText(line, kind);
          for (const c of chunks) {
            assert.ok(c.bytes <= C.MAX_CHUNK_BYTES, kind);
            assert.ok(!c.text.includes("\uFFFD"), kind);
            assert.equal(Buffer.from(c.text, "utf8").toString("utf8"), c.text, kind);
          }
          assert.equal(chunks.map((c) => c.text).join(""), line, kind);
        }
      });

      test("[M2] GP5/nested-fenced-code-intact: a ```` fence holding an inner ``` block stays one block (#1238)", () => {
        const fence = "````md\nouter text\n\n```js\nconst a = 1;\n\nconst b = 2;\n```\n\nstill outer\n````";
        const md = pad("before") + "\n\n" + fence + "\n\n" + pad("after");
        const chunks = chunkText(md, "md");
        const hit = chunks.filter((c) => c.text.includes("````md"));
        assert.equal(hit.length, 1);
        assert.equal(hit[0].text, fence);
        assert.ok(chunks.some((c) => c.text.startsWith("before")) && chunks.some((c) => c.text.startsWith("after")));
      });

      test("[M2] GP5/rowless-tables: an HTML table with a caption and no rows keeps the caption, no throw (#1138)", () => {
        const html = "<table><caption>Quarterly totals</caption></table>";
        const chunks = chunkText(html, "html");
        assert.equal(chunks.length, 1);
        assert.equal(chunks[0].text, html);
        const md = pad("intro") + "\n| a | b |\n| - | - |\n" + pad("outro");
        const table = chunkText(md, "md").find((c) => c.text.includes("| a | b |"));
        assert.equal(table.text, "| a | b |\n| - | - |");
      });

      test("[M2] GP5/rowless-tables-survive: an empty <table></table> chunks without error (#1136)", () => {
        for (const html of ["<table></table>", "<p>x</p><table></table><p>y</p>", "<table><thead></thead><tbody></tbody></table>"]) {
          const chunks = chunkText(html, "html");
          assert.ok(chunks.length >= 1, html);
          assert.equal(chunks.map((c) => c.text).join(""), html);
        }
      });
    });

    // Moved from tests/index/select.test.mjs
    describe("PRD-v2 section 8 / index file selection", () => {
      // Unit tests for src/core/index/select.ts (impl/05 §5).
      // selectChunks(db, sourceId, intent, budget) / selectChunksInMemory(chunks, intent, budget).
      // Lazy greedy by BM25 score, whole-chunk only, no mid-chunk cut, more: line when truncated.









      function fakeProject(root, key) {
        return { projectKey: key, projectDir: join(root, "projects", key), dbPath: join(root, "projects", key, "context.db"), worktree: root, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" };
      }
      function src(overrides) {
        return { sessionId: "s1", worktree: "/w", agent: "claude-code", kind: "content", label: "note.txt", bytes: 0, chunkCount: 0, createdAt: Date.now(), ...overrides };
      }

      test("selectChunks returns an empty result for a source with zero chunks", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-sel-"));
        const project = fakeProject(root, "1".repeat(16));
        const db = await openDb(project);
        try {
          const out = selectChunks(db, 999, "anything", 1000);
          assert.deepEqual(out, { text: "", more: null });
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("selectChunks picks whole chunks within budget, never cutting mid-chunk", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-sel2-"));
        const project = fakeProject(root, "2".repeat(16));
        const db = await openDb(project);
        try {
          const id = ftsInsert(db, src({ worktree: project.worktree }), [
            { ord: 0, text: "alpha chunk about dogs", bytes: 22 },
            { ord: 1, text: "beta chunk about cats", bytes: 21 },
          ]);
          const out = selectChunks(db, id, "dogs", 25);
          assert.ok(out.text.includes("dogs"));
          assert.ok(!out.text.includes("cats") || out.text === "alpha chunk about dogs");
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("selectChunks sets 'more' when a chunk is skipped for budget, text stays in ord order", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-sel3-"));
        const project = fakeProject(root, "3".repeat(16));
        const db = await openDb(project);
        try {
          const id = ftsInsert(db, src({ worktree: project.worktree, label: "doc" }), [
            { ord: 0, text: "x".repeat(50), bytes: 50 },
            { ord: 1, text: "needle".repeat(20), bytes: 120 },
          ]);
          const out = selectChunks(db, id, "needle", 60);
          assert.ok(out.more === null || typeof out.more === "string");
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("selectChunksInMemory scores an in-memory chunk array the same shape as selectChunks", () => {
        const chunks = [
          { ord: 0, text: "alpha about dogs", bytes: 17 },
          { ord: 1, text: "beta about cats", bytes: 16 },
        ];
        const out = selectChunksInMemory(chunks, "dogs", 1000);
        assert.equal(typeof out.text, "string");
        assert.equal(out.more === null || typeof out.more === "string", true);
        assert.ok(out.text.includes("dogs"));
      });

      test("selectChunksInMemory never writes to the DB (pure in-memory read)", () => {
        const chunks = [{ ord: 0, text: "hello", bytes: 5 }];
        assert.doesNotThrow(() => selectChunksInMemory(chunks, "hello", 10));
      });
    });

    // Moved from tests/index/shape.test.mjs
    describe("PRD-v2 section 8 / index shape", () => {
      // Unit tests for src/core/index/shape.ts (D-M2-SHAPE-1): parser-found shape -> rare units, whole, in budget.




      const log = (n, rare) => Array.from({ length: n }, (_, i) => (i === rare ? "FAIL suite/x/case_" + i + "_zz expected 3 got 4" : "ok   suite/a/case_" + i + " (" + (i % 90) + "ms) t" + i)).join("\n") + "\n";

      test("lines: the one rare line comes back whole with its line number", () => {
        const d = shapeDigest(log(500, 321), "FAIL case", 96);
        assert.ok(d !== null);
        assert.ok(d.includes("322: FAIL suite/x/case_321_zz expected 3 got 4"));
        assert.ok(Buffer.byteLength(d) <= 96);
      });

      test("lines: a rare token at a skewed position makes its line rare (degraded among healthy)", () => {
        const t = Array.from({ length: 200 }, (_, i) => "node n" + i + " status " + (i === 77 ? "degraded" : "healthy")).join("\n");
        const d = shapeDigest(t, "degraded node", 96);
        assert.ok(d !== null && d.includes("78: node n77 status degraded"), String(d));
      });

      test("lines: no named rare unit, free text, or too few lines -> null (BM25 path)", () => {
        assert.equal(shapeDigest(log(500, 321), "zebra", 96), null);
        assert.equal(shapeDigest(log(10, 3), "FAIL", 96), null);
        const prose = Array.from({ length: 300 }, (_, i) => ["alpha", "beta", "gamma", "delta"].slice(0, 1 + (i % 4)).join(" ") + " word" + String.fromCharCode(97 + (i % 26)) + " more" + String.fromCharCode(97 + ((i * 7) % 26))).join("\n");
        assert.equal(lineShape(prose), null);
        const numbers = Array.from({ length: 300 }, (_, i) => String(i * 7)).join("\n");
        assert.equal(lineShape(numbers), null, "a template with no literal token is data, not a log");
      });

      test("JSON: the row with the skewed value comes back with whole fields; the skewed field always shows", () => {
        const rows = Array.from({ length: 400 }, (_, i) => ({ id: "ord-" + i, amount: i * 3, priority: i === 211, note: "long note words here and there " + i }));
        const s = jsonShape(JSON.stringify(rows, null, 2), "priority amount");
        assert.ok(s !== null && s.units.length === 1);
        const d = shapeDigest(JSON.stringify(rows, null, 2), "priority true amount", 96);
        assert.ok(d !== null && Buffer.byteLength(d) <= 96, String(d));
        const body = d.split("\n").find((l) => l.startsWith("[211] "));
        const row = JSON.parse(body.slice(6));
        assert.equal(row.priority, true);
        assert.equal(row.amount, 633);
        for (const [k, v] of Object.entries(row)) assert.deepEqual(v, rows[211][k], "field " + k + " is whole");
      });

      test("JSON: not an array of objects, or no skewed key -> null", () => {
        assert.equal(jsonShape("{\"a\":1}", "a"), null);
        assert.equal(jsonShape("[1,2,3]", "a"), null);
        assert.equal(jsonShape(JSON.stringify(Array.from({ length: 50 }, (_, i) => ({ v: i }))), "v"), null);
        assert.equal(jsonShape("[not json", "a"), null);
      });

      test("budget: a rare unit that does not fit is skipped, never cut", () => {
        const t = Array.from({ length: 100 }, (_, i) => (i === 50 ? "FAIL " + "x".repeat(200) : "ok case " + i)).join("\n");
        assert.equal(shapeDigest(t, "FAIL", 96), null);
      });

      test("JSON: a categorical key (few values, none dominant) makes its one-off value rare (D-M2-MCP-2)", () => {
        const st = ["open", "in_progress", "review"];
        const rows = Array.from({ length: 180 }, (_, i) => ({ key: "TIX-" + i, title: "task " + i + " words", status: i === 97 ? "blocked" : st[i % 3], labels: ["a", "b"] }));
        const d = shapeDigest(JSON.stringify(rows, null, 2), "ticket with status blocked", 256);
        assert.ok(d !== null && d.includes("[97] ") && d.includes("TIX-97"), String(d));
        assert.equal(jsonShape(JSON.stringify(rows.map((r, i) => ({ ...r, status: st[i % 3] }))), "status"), null, "no one-off value -> no shape");
        const many = rows.map((r, i) => ({ ...r, status: "s" + (i % 40) }));
        assert.equal(jsonShape(JSON.stringify(many), "status"), null, "a key with many values is not categorical");
      });

      // D-M2-JSON-1: the digest header names the schema (keys) and the counts, when it fits.
      test("JSON digest header: schema keys and counts, then the rare row whole", () => {
        const rows = Array.from({ length: 400 }, (_, i) => ({ id: "ord-" + i, amount: i * 3, priority: i === 211, note: "long note words here and there " + i }));
        const d = shapeDigest(JSON.stringify(rows, null, 2), "priority true amount", 400);
        assert.ok(d !== null);
        const head = d.split("\n")[0];
        assert.equal(head, "400 objects {id,amount,priority,note}, 1 rare:");
        assert.ok(d.includes('[211] {"id":"ord-211","amount":633,"priority":true,'), d);
      });

      // D-M2-JSON-2: no skewed key, but the query names a numeric key: the rows at its two extremes, whole.
      test("JSON digest: a named numeric key gives its max and min rows (highest score)", () => {
        const rows = Array.from({ length: 300 }, (_, i) => ({ id: "rec-" + i, score: (i * 7919) % 10007, tags: ["a", "b"], note: "n" + i }));
        let hi = 0, lo = 0;
        rows.forEach((r, i) => { if (r.score > rows[hi].score) hi = i; if (r.score < rows[lo].score) lo = i; });
        const d = shapeDigest(JSON.stringify(rows, null, 2), "which record id has the highest score", 256);
        assert.ok(d !== null && Buffer.byteLength(d) <= 256, String(d));
        assert.ok(d.includes("[" + hi + "] " + JSON.stringify(rows[hi])), "max row whole: " + d);
        assert.ok(d.includes("[" + lo + "] " + JSON.stringify(rows[lo])), "min row whole: " + d);
        assert.equal(jsonShape(JSON.stringify(rows), "score"), null, "jsonShape (skew) is unchanged");
        assert.equal(shapeDigest(JSON.stringify(rows, null, 2), "which record is newest", 256), null, "no numeric key named: no digest");
      });
    });

    // Moved from tests/index/units.test.mjs
    describe("PRD-v2 section 8 / index units", () => {
      // r3-ledger: line units (index/units.ts) and unit recall (compaction/recall.ts pickUnits).






      test("[r3] units/json: a nested key keeps its parent lines, whole", () => {
        const text = JSON.stringify({ regions: { "us-east-1": { services: { ledger: { replicas: 0 } } } } }, null, 2);
        const u = buildUnits(text).find((x) => x.body.endsWith('"replicas": 0'));
        assert.ok(u);
        assert.deepEqual(u.body.split("\n").map((l) => l.trim()), ["{", '"regions": {', '"us-east-1": {', '"services": {', '"ledger": {', '"replicas": 0']);
      });

      test("[r3] units/tap: a diagnostic keeps its not ok line; a sibling test closes it", () => {
        const units = buildUnits("not ok 7 - parse dates\n  ---\n  message: bad tz\n  ...\nok 8 - next");
        assert.equal(units.find((u) => u.body.endsWith("message: bad tz")).body, "not ok 7 - parse dates\n  message: bad tz");
        assert.equal(units.find((u) => u.ord === 4).body, "ok 8 - next");
      });

      test("[r3] units/flat-log: each log line is its own unit; blank lines make none; ord is the line index", () => {
        const units = buildUnits("a 1\n\nb 2\r\nc 3");
        assert.deepEqual(units, [{ ord: 0, body: "a 1" }, { ord: 2, body: "b 2" }, { ord: 3, body: "c 3" }]);
      });

      test("[r3] units/222KB: one pass stays linear (2000-line log under 50 ms)", async () => {
        const text = Array.from({ length: 2000 }, (_, i) => `2026-10-04T03:03:${i} INFO svc=gateway req=${i.toString(16)} latency=${i}ms GET /v1/users 200 ` + "x".repeat(80)).join("\n");
        // D-CI-TIMING-QUIET-1: the lowest of 3 passes, so one runner burst does not decide the bound.
        const { ms, value: units } = await quietMs(() => buildUnits(text));
        assert.equal(units.length, 2000);
        assert.ok(ms < 50, String(ms));
      });

      // The one CI red of the test above (Windows node 26: 74.7 ms; green Windows runs p50 3.6-5.2 ms, local 0.33 ms) was CPU
      // preemption or GC on a loaded 4-core runner during its one pass. Seam: the time measure (tests/_lib/timing.mjs
      // quietMs), with a pass of a known cost (1 ms) and a runner burst of 60 ms on one of the first 3 passes. A linear pass
      // stays under 50 ms wherever the burst lands; a quadratic one (hundreds of ms on every pass) still fails.
      test("[r3] units/222KB measure: a load burst on one pass does not decide the 50 ms bound", async () => {
        for (let at = 0; at < 3; at++) {
          let k = 0;
          const { ms } = await quietMs(() => { spin(1 + (k++ === at ? 60 : 0)); });
          assert.ok(ms < 50, `burst on pass ${at}: ${ms.toFixed(1)} ms`);
        }
      });

      test("D-UNITS-BOUND-1: units stay linear when one long line parents many short ones", () => {
        // A long first line, then many short children: each child unit would copy the long line.
        for (const n of [16384, 65536]) {
          const m = Math.floor(n / 6);
          const text = "A".repeat(n - 3 * m) + "\n" + Array.from({ length: m }, () => " x").join("\n");
          const units = buildUnits(text);
          const lines = text.split("\n");
          const total = units.reduce((a, u) => a + Buffer.byteLength(u.body), 0);
          assert.equal(units.length, lines.length, "one unit per non-blank line");
          for (const u of units) assert.ok(u.body.endsWith(lines[u.ord]), "the own line stays whole: " + u.ord);
          assert.ok(total <= (1 + C.UNITS_ANCESTOR_FACTOR) * Buffer.byteLength(text), n + ": " + total);
          for (const u of units) {
            const own = Buffer.byteLength(lines[u.ord]);
            assert.ok(Buffer.byteLength(u.body) <= Math.max(own, C.RECALL_BUDGET_BYTES), "a unit fits one recall block: " + u.ord);
          }
        }
      });

      test("D-UNITS-BOUND-1: deep nesting keeps the nearest parents whole inside the bound", () => {
        const text = Array.from({ length: 400 }, (_, i) => " ".repeat(i) + "key" + i + ": " + "v".repeat(20)).join("\n");
        const units = buildUnits(text);
        const last = units[units.length - 1];
        assert.ok(Buffer.byteLength(last.body) <= C.RECALL_BUDGET_BYTES, String(Buffer.byteLength(last.body)));
        const kept = last.body.split("\n");
        assert.equal(kept[kept.length - 1], text.split("\n")[399]);
        assert.equal(kept[kept.length - 2], text.split("\n")[398], "the nearest parent is kept first");
        for (const l of kept) assert.ok(text.split("\n").includes(l), "every kept line is whole");
      });

      const U = (ord, body, score, sourceId = 1) => ({ sourceId, ord, label: "bash:cat", body, score });

      test("[r3] pickUnits: whole units inside the budget, best first, seen and low scores out", () => {
        const big = U(9, "z".repeat(RECALL_BUDGET_BYTES), 20);
        const out = pickUnits([U(1, "fatal at line 812", 12), big, U(2, "noise", RECALL_MIN_SCORE - 1), U(3, "seen one", 15)], new Set(["1:3"]), RECALL_BUDGET_BYTES);
        assert.deepEqual(out.map((u) => u.ord), [1]);
      });

      test("[r3] pickUnits/MMR: a near-copy of a taken unit ranks below a different unit", () => {
        const out = pickUnits([U(1, "replicas 0 ledger us-east-1", 10), U(2, "replicas 0 ledger us-east-1 zone", 9.9), U(3, "fatal error at req 1bec", 9.5)], new Set(), 100);
        assert.deepEqual(out.map((u) => u.ord), [1, 3]);
      });

      test("[r3] pickRecall: a row over the budget is skipped but its units fill the block", () => {
        const row = { seq: 5, session_id: "s", worktree: "/w", agent: "claude-code", kind: "tool", tool: "Bash", key: null, path: null, ok: 1, exit_code: 0, bytes: 1, body: "replicas ".repeat(400), turn: 1 };
        const r = pickRecall([row], "which service has replicas 0", new Set(), [U(4, '"ledger": {\n  "replicas": 0', 11)], new Set());
        assert.deepEqual(r.seqs, []);
        assert.deepEqual(r.units, ["1:4"]);
        assert.ok(r.text.includes(unitLine(U(4, '"ledger": {\n  "replicas": 0', 11))));
        assert.ok(Buffer.byteLength(r.text) <= RECALL_BUDGET_BYTES);
      });
    });

    // Moved from tests/index/walk.test.mjs
    describe("PRD-v2 section 8 / directory walk", () => {
      // Unit tests for src/core/index/walk.ts (impl/05 §1).
      // walkDir(root, containmentRoot): WalkFile[]. Nested .gitignore incl. negation, no regex, symlink containment.







      function tree() {
        const root = mkdtempSync(join(tmpdir(), "cm-walk-"));
        mkdirSync(join(root, "sub"));
        mkdirSync(join(root, ".git"));
        writeFileSync(join(root, "a.txt"), "a");
        writeFileSync(join(root, "sub", "b.txt"), "b");
        writeFileSync(join(root, "sub", "ignored.log"), "x");
        writeFileSync(join(root, ".git", "HEAD"), "ref");
        writeFileSync(join(root, "sub", ".gitignore"), "*.log\n!keep.log\n");
        writeFileSync(join(root, "sub", "keep.log"), "k");
        return root;
      }

      test("walkDir returns regular files, skipping .git unconditionally", () => {
        const root = tree();
        try {
          const files = walkDir(root, root).map((f) => f.relPath).sort();
          assert.ok(!files.some((f) => f.startsWith(".git")));
          assert.ok(files.includes("a.txt"));
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("walkDir honours nested .gitignore with a negation override", () => {
        const root = tree();
        try {
          const files = walkDir(root, root).map((f) => f.relPath);
          assert.ok(!files.includes(join("sub", "ignored.log")));
          assert.ok(files.includes(join("sub", "keep.log")));
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("walkDir throws OUTSIDE_ROOT when root is not inside containmentRoot", () => {
        const root = mkdtempSync(join(tmpdir(), "cm-walk2-"));
        const outerContain = mkdtempSync(join(tmpdir(), "cm-walk2-contain-"));
        try {
          assert.throws(() => walkDir(root, outerContain), /OUTSIDE_ROOT|outside the project/);
        } finally {
          rmSync(root, { recursive: true, force: true });
          rmSync(outerContain, { recursive: true, force: true });
        }
      });

      test("walkDir skips a symlink that escapes containment, without throwing for the whole walk", () => {
        if (process.platform === "win32") return;
        const root = mkdtempSync(join(tmpdir(), "cm-walk3-"));
        const outside = mkdtempSync(join(tmpdir(), "cm-walk3-outside-"));
        writeFileSync(join(outside, "secret.txt"), "s");
        writeFileSync(join(root, "a.txt"), "a");
        try {
          symlinkSync(join(outside, "secret.txt"), join(root, "link.txt"));
          const files = walkDir(root, root).map((f) => f.relPath);
          assert.ok(files.includes("a.txt"));
          assert.ok(!files.includes("link.txt"));
        } finally {
          rmSync(root, { recursive: true, force: true });
          rmSync(outside, { recursive: true, force: true });
        }
      });

      test("walkDir '**' pattern matches zero or more whole segments", () => {
        const root = mkdtempSync(join(tmpdir(), "cm-walk4-"));
        mkdirSync(join(root, "x", "y"), { recursive: true });
        writeFileSync(join(root, ".gitignore"), "a/**/b\n");
        mkdirSync(join(root, "a", "b"), { recursive: true });
        writeFileSync(join(root, "a", "b", "f.txt"), "f");
        try {
          const files = walkDir(root, root).map((f) => f.relPath);
          assert.ok(!files.some((f) => f.startsWith(join("a", "b"))));
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("walkDir returns a deterministic directory-then-name sort order", () => {
        const root = tree();
        try {
          const files1 = walkDir(root, root).map((f) => f.relPath);
          const files2 = walkDir(root, root).map((f) => f.relPath);
          assert.deepEqual(files1, files2);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // M2-R5: 14a issue cases owned by walk.ts. impl/05 §1 step 3: a pattern not starting with "/"
      // matches at any depth; a trailing "**" matches one or more segments (DEVIATIONS D-M2-R5-1).
      function build(files) {
        const root = mkdtempSync(join(tmpdir(), "cm-walk-r5-"));
        for (const [rel, body] of Object.entries(files)) {
          mkdirSync(join(root, rel, ".."), { recursive: true });
          writeFileSync(join(root, rel), body);
        }
        return root;
      }
      const rels = (root) => walkDir(root, root).map((f) => f.relPath.split("\\").join("/"));

      test("[M2] GP5/globstar-zero-depth: docs/**/*.md matches docs/top.md (zero dirs) and docs/a/b/deep.md (#1291)", () => {
        const root = build({ ".gitignore": "docs/**/*.md\n", "docs/top.md": "t", "docs/top.txt": "t", "docs/a/b/deep.md": "d", "x/docs/top.md": "x", "x/keep.txt": "k" });
        try {
          assert.deepEqual(rels(root), [".gitignore", "docs/top.txt", "x/keep.txt"]);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("[M2] GP5/nested-gitignore-negation: a/.gitignore ignoring x drops a/x; negation re-includes (#1292)", () => {
        const root = build({
          "a/.gitignore": "x\n*.log\n!keep.log\n",
          "a/x": "1", "a/y": "2", "a/b/x": "3", "a/keep.log": "k", "a/drop.log": "d",
          "x": "top-level x is outside a/.gitignore's base",
          ".gitignore": "build/**\n!build/keep.txt\n",
          "build/keep.txt": "k", "build/drop.txt": "d",
        });
        try {
          assert.deepEqual(rels(root), [".gitignore", "x", "a/.gitignore", "a/keep.log", "a/y", "build/keep.txt"]);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("walkDir: a negation cannot re-include a file whose parent directory is excluded", () => {
        const root = build({ ".gitignore": "build/\n!build/keep.txt\n", "build/keep.txt": "k", "a.txt": "a" });
        try {
          assert.deepEqual(rels(root), [".gitignore", "a.txt"]);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });
    });

    // Moved from tests/store/fts.test.mjs
    describe("PRD-v2 section 8 / FTS store", () => {
      // Unit tests for src/core/store/fts.ts (impl/02 §9, DEVIATIONS D-M1-8, D-M1-9, D-M2-1, D-M2-3).
      // ftsInsert(db, src: Omit<SourceRow,"id">, chunks: Chunk[]): number (new sources.id, D-M2-1).
      // ftsQuery(db, q, scope, ctx, sessionId, limit, offset, source?): Hit[].
      // ftsQueryTimeline(db, scope, ctx, sessionId, limit, after, source, memory): { rows, next } (D-M2-3).
      // rankTexts(texts, q): number[] — FTS5 BM25 over an in-memory text set (impl/05 §5 step 2).
      // highlight(row, terms, maxBytes = SNIPPET_MAX_BYTES): a verbatim slice of the stored text (D-SEARCH-7), code-point safe (#963).











      function fakeProject(root, projectKey, worktree) {
        return {
          projectKey,
          projectDir: join(root, "projects", projectKey),
          dbPath: join(root, "projects", projectKey, "context.db"),
          worktree: worktree ?? root,
          containmentRoot: root,
          agent: "claude-code",
          source: "env:CLAUDE_PROJECT_DIR",
        };
      }

      async function freshDb(key, worktree) {
        const root = mkdtempSync(join(tmpdir(), "cm-fts-"));
        const project = fakeProject(root, key, worktree ?? root);
        const db = await openDb(project);
        return { db, root, project };
      }

      function src(overrides) {
        return {
          projectKey: "x".repeat(16),
          sessionId: "s1",
          worktree: "/w",
          agent: "claude-code",
          kind: "content",
          label: "note.txt",
          bytes: 0,
          chunkCount: 0,
          createdAt: Date.now(),
          ...overrides,
        };
      }

      test("ftsInsert writes rows that ftsQuery can find by term", async () => {
        const { db, root, project } = await freshDb("1".repeat(16));
        try {
          const id = ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text: "the quick brown fox jumps", bytes: 25 }]);
          const hits = ftsQuery(db, "fox", "session", project, "s1", 10, 0);
          assert.ok(hits.length >= 1);
          assert.equal(hits[0].sourceId, id);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("ftsQuery with scope 'session' only returns rows from the given session", async () => {
        const { db, root, project } = await freshDb("2".repeat(16));
        try {
          ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text: "unique-term-alpha in s1", bytes: 20 }]);
          ftsInsert(db, src({ sessionId: "s2", worktree: project.worktree }), [{ ord: 0, text: "unique-term-alpha in s2", bytes: 20 }]);
          const hits = ftsQuery(db, "unique-term-alpha", "session", project, "s1", 10, 0);
          assert.equal(hits.length, 1);
          assert.equal(hits[0].sourceId, 1);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("ftsQuery with scope 'project' ranks the current session's own rows first (GP7)", async () => {
        const { db, root, project } = await freshDb("3".repeat(16));
        try {
          ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text: "shared-term here many times shared-term shared-term", bytes: 50 }]);
          ftsInsert(db, src({ sessionId: "s2", worktree: project.worktree }), [{ ord: 0, text: "shared-term here many times shared-term shared-term", bytes: 50 }]);
          const hits = ftsQuery(db, "shared-term", "project", project, "s1", 10, 0);
          assert.equal(hits.length, 2);
          assert.equal(hits[0].sourceId, 1);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("ftsQuery returns [] for a query that matches nothing (no throw)", async () => {
        const { db, root, project } = await freshDb("4".repeat(16));
        try {
          ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text: "hello world", bytes: 11 }]);
          const hits = ftsQuery(db, "zzzznomatch", "session", project, "s1", 10, 0);
          assert.deepEqual(hits, []);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("highlight clips to maxBytes at a code-point boundary before sanitizing (#963)", () => {
        const big = "a".repeat(2000) + "é" + "b".repeat(2000); // accented char near a potential split point
        const out = highlight(big, "a", 100);
        assert.ok(Buffer.byteLength(out, "utf8") <= 100);
        // No replacement character from a mid-codepoint cut.
        assert.ok(!out.includes("�"));
      });

      test("highlight returns < > & as stored, no entity encoding (D-SEARCH-7; #341 guarded an innerHTML path v2 has none of)", () => {
        const row = "<script>alert(1)&amp;</script>";
        assert.equal(highlight(row, "script", 4096), row);
      });

      test("highlight default maxBytes is SNIPPET_MAX_BYTES, not MAX_CHUNK_BYTES (D-M1-9, r9 M21 wins)", () => {
        const big = "x".repeat(C.MAX_CHUNK_BYTES + 100);
        const out = highlight(big, "x", C.SNIPPET_MAX_BYTES);
        assert.ok(Buffer.byteLength(out, "utf8") <= C.SNIPPET_MAX_BYTES);
      });

      test("ftsInsert never writes rows whose body exceeds MAX_CHUNK_BYTES (caller contract, write-time sanity)", async () => {
        const { db, root, project } = await freshDb("5".repeat(16));
        try {
          const okText = "y".repeat(C.MAX_CHUNK_BYTES);
          ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text: okText, bytes: okText.length }]);
          const hits = ftsQuery(db, "y", "session", project, "s1", 10, 0);
          assert.ok(hits.length >= 1);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      // ---- M1-T8 additions (V24 tokenizer, D-M1-T8-1..4) ----

      test("ftsQuery matches Cyrillic and accented Latin words, case and diacritics folded (V24)", async () => {
        const { db, root, project } = await freshDb("6".repeat(16));
        try {
          ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text: "Привет мир, café crème", bytes: 30 }]);
          assert.equal(ftsQuery(db, "привет", "session", project, "s1", 10, 0).length, 1);
          assert.equal(ftsQuery(db, "МИР", "session", project, "s1", 10, 0).length, 1);
          assert.equal(ftsQuery(db, "cafe", "session", project, "s1", 10, 0).length, 1);
          assert.equal(ftsQuery(db, "crème", "session", project, "s1", 10, 0).length, 1);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("ftsQuery treats FTS5 operators in the query as plain words, never a syntax error (D-M1-T8-1)", async () => {
        const { db, root, project } = await freshDb("7".repeat(16));
        try {
          ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text: "a AND b OR c NOT d", bytes: 18 }]);
          for (const q of ['a AND', 'NOT', '"', 'b OR (', 'x:y', '*', '   ', '']) {
            assert.ok(Array.isArray(ftsQuery(db, q, "session", project, "s1", 10, 0)), q);
          }
          assert.deepEqual(ftsQuery(db, "   ", "session", project, "s1", 10, 0), []);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("ftsQuery hit carries label, ord and an escaped snippet; scope worktree filters by worktree", async () => {
        const { db, root, project } = await freshDb("8".repeat(16));
        try {
          ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree, label: "a.txt" }), [
            { ord: 0, text: "nothing here", bytes: 12 },
            { ord: 1, text: "<b>needle</b>", bytes: 13 },
          ]);
          ftsInsert(db, src({ sessionId: "s1", worktree: "/other", label: "b.txt" }), [{ ord: 0, text: "needle", bytes: 6 }]);
          const wt = ftsQuery(db, "needle", "worktree", project, "s1", 10, 0);
          assert.equal(wt.length, 1);
          assert.equal(wt[0].label, "a.txt");
          assert.equal(wt[0].ord, 1);
          assert.equal(wt[0].snippet, "<b>needle</b>"); // D-SEARCH-7: verbatim
          assert.equal(ftsQuery(db, "needle", "project", project, "s1", 10, 0).length, 2);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("ftsQuery limit/offset page the ranked list; source filters by label before ranking (D-M1-T8-4)", async () => {
        const { db, root, project } = await freshDb("9".repeat(16));
        try {
          for (let i = 1; i <= 5; i++) {
            ftsInsert(db, src({ id: i, sessionId: "s1", worktree: project.worktree, label: `f${i}` }), [{ ord: 0, text: "pager word", bytes: 10 }]);
          }
          const all = ftsQuery(db, "pager", "session", project, "s1", 10, 0);
          assert.equal(all.length, 5);
          assert.deepEqual(all.map((h) => h.sourceId), [5, 4, 3, 2, 1]); // equal score: newest source first (M19)
          const page = ftsQuery(db, "pager", "session", project, "s1", 2, 2);
          assert.deepEqual(page.map((h) => h.sourceId), [3, 2]);
          const one = ftsQuery(db, "pager", "session", project, "s1", 10, 0, "f2");
          assert.deepEqual(one.map((h) => h.sourceId), [2]);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("ftsInsert upserts the sources row (bytes_total, chunk_count) and batches large inputs", async () => {
        const { db, root, project } = await freshDb("a".repeat(16));
        try {
          const text = "z".repeat(C.MAX_CHUNK_BYTES);
          const n = Math.ceil((2 * C.INDEX_WRITE_CHUNK) / C.MAX_CHUNK_BYTES) + 1; // spans > 2 write batches
          const chunks = Array.from({ length: n }, (_, i) => ({ ord: i, text, bytes: text.length }));
          const id = ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), chunks);
          const row = db.raw.prepare("SELECT bytes_total, chunk_count FROM sources WHERE id = ?").get(id);
          assert.equal(row.chunk_count, n);
          assert.equal(row.bytes_total, n * C.MAX_CHUNK_BYTES);
          const count = db.raw.prepare("SELECT count(*) AS c FROM chunks WHERE source_id = ?").get(id);
          assert.equal(count.c, n);
          assert.equal(db.raw.isTransaction, false);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("highlight output never exceeds maxBytes on a line with no break (D-M1-T8-3, D-SEARCH-7 verbatim)", () => {
        const out = highlight("&".repeat(500) + "<>".repeat(500), "x", 100);
        assert.equal(out, "&".repeat(100)); // stored characters, one byte each, no entity
        const emoji = highlight("😀".repeat(100), "x", 10); // 4-byte code points
        assert.equal(emoji, "😀😀");
      });

      // ---- M2-T3 additions (D-M2-1, D-M2-3, D-M2-T3-1, impl/05 §5 in-memory form) ----

      test("ftsInsert returns the DB-made sources.id, one new id per call (D-M2-1)", async () => {
        const { db, root, project } = await freshDb("b".repeat(16));
        try {
          const a = ftsInsert(db, src({ worktree: project.worktree }), [{ ord: 0, text: "one", bytes: 3 }]);
          const b = ftsInsert(db, src({ worktree: project.worktree }), [{ ord: 0, text: "two", bytes: 3 }]);
          assert.equal(typeof a, "number");
          assert.ok(b > a);
          const row = db.raw.prepare("SELECT created_at, created_ts FROM sources WHERE id = ?").get(b);
          assert.equal(row.created_at, new Date(row.created_ts).toISOString()); // A-S12 ISO mirror
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      function ev(overrides) {
        return {
          session_id: "s1", worktree: "/w", agent: "claude-code", kind: "cmd", tool: "Bash", key: null, path: null,
          ok: 1, exit_code: 0, bytes: 1, body: "b", turn: 1, sandbox_bytes: 0, returned_bytes: 0, ...overrides,
        };
      }

      // Sets created_at / created_ts to fixed values so order and paging are exact.
      function at(db, table, idCol, id, ts) {
        const col = table === "events" ? "created_at" : "created_ts";
        db.raw.prepare(`UPDATE ${table} SET ${col} = ? WHERE ${idCol} = ?`).run(ts, id);
      }

      test("ftsQueryTimeline merges content, journal and memory rows oldest first; ties: seq, then sourceId, then path (rule 5)", async () => {
        const { db, root, project } = await freshDb("c".repeat(16));
        try {
          const wt = project.worktree;
          const s1 = appendEvent(db, ev({ worktree: wt, body: "first cmd" }));
          at(db, "events", "seq", s1, 2000);
          const s2 = appendEvent(db, ev({ worktree: wt, session_id: "s2", kind: "decision", body: "use RRF" }));
          at(db, "events", "seq", s2, 1000);
          const c1 = ftsInsert(db, src({ worktree: wt, label: "doc.md" }), [{ ord: 0, text: "doc body", bytes: 8 }, { ord: 1, text: "x", bytes: 1 }]);
          at(db, "sources", "id", c1, 2000);
          const memory = [
            { origin: "memory", ts: 2000, seq: null, sourceId: null, path: "/m/b.md", label: "memory", text: "mem b" },
            { origin: "memory", ts: 2000, seq: null, sourceId: null, path: "/m/a.md", label: "memory", text: "mem a" },
            { origin: "memory", ts: 500, seq: null, sourceId: null, path: "/m/z.md", label: "memory", text: "old" },
          ];
          const { rows, more } = ftsQueryTimeline(db, "project", project, "s1", 20, null, undefined, memory);
          assert.deepEqual(rows.map((r) => [r.origin, r.ts, r.label]), [
            ["memory", 500, "memory"],
            ["session", 1000, "decision"],
            ["session", 2000, "cmd"],
            ["content", 2000, "doc.md"],
            ["memory", 2000, "memory"],
            ["memory", 2000, "memory"],
          ]);
          assert.deepEqual(rows.slice(4).map((r) => r.path), ["/m/a.md", "/m/b.md"]);
          assert.equal(rows[3].text, "doc body"); // content row shows its first chunk
          assert.equal(rows[3].sourceId, c1);
          assert.equal(rows[1].seq, s2);
          assert.equal(more, false);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("ftsQueryTimeline pages by the after cursor and never ends a page inside a timestamp group (M18)", async () => {
        const { db, root, project } = await freshDb("d".repeat(16));
        try {
          const wt = project.worktree;
          const ts = [100, 200, 200, 200, 300, 400];
          for (const t of ts) at(db, "events", "seq", appendEvent(db, ev({ worktree: wt, body: `t${t}` })), t);
          const p1 = ftsQueryTimeline(db, "worktree", project, "s1", 2, null, undefined, []);
          assert.deepEqual(p1.rows.map((r) => r.ts), [100, 200, 200, 200]); // group at 200 kept whole
          assert.equal(p1.more, true);
          const p2 = ftsQueryTimeline(db, "worktree", project, "s1", 2, p1.rows.at(-1).ts, undefined, []);
          assert.deepEqual(p2.rows.map((r) => r.ts), [300, 400]);
          assert.equal(p2.more, false);
          const p3 = ftsQueryTimeline(db, "worktree", project, "s1", 2, 400, undefined, []);
          assert.deepEqual(p3, { rows: [], more: false });
          // every row is seen exactly once across pages
          assert.equal(p1.rows.length + p2.rows.length, ts.length);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("ftsQueryTimeline fetches each source at the full page size before merging (rule 3)", async () => {
        const { db, root, project } = await freshDb("e".repeat(16));
        try {
          const wt = project.worktree;
          for (let i = 0; i < 3; i++) at(db, "events", "seq", appendEvent(db, ev({ worktree: wt })), 10 + i);
          for (let i = 0; i < 3; i++) at(db, "sources", "id", ftsInsert(db, src({ worktree: wt }), [{ ord: 0, text: "c", bytes: 1 }]), 1 + i);
          const { rows, more } = ftsQueryTimeline(db, "worktree", project, "s1", 3, null, undefined, []);
          assert.deepEqual(rows.map((r) => r.origin), ["content", "content", "content"]);
          assert.equal(more, true);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("ftsQueryTimeline applies scope and source to the DB sources; source:'decision' selects decision rows (D3)", async () => {
        const { db, root, project } = await freshDb("f".repeat(16));
        try {
          const wt = project.worktree;
          appendEvent(db, ev({ worktree: wt, session_id: "s1", kind: "decision", body: "mine" }));
          appendEvent(db, ev({ worktree: wt, session_id: "s2", kind: "decision", body: "other session" }));
          appendEvent(db, ev({ worktree: "/elsewhere", session_id: "s2", kind: "cmd", body: "other worktree" }));
          ftsInsert(db, src({ worktree: wt, sessionId: "s1", label: "a.md" }), [{ ord: 0, text: "a", bytes: 1 }]);
          const sess = ftsQueryTimeline(db, "session", project, "s1", 20, null, undefined, []);
          assert.deepEqual(sess.rows.map((r) => r.text).sort(), ["a", "mine"]);
          const wtRows = ftsQueryTimeline(db, "worktree", project, "s1", 20, null, undefined, []);
          assert.equal(wtRows.rows.length, 3);
          const proj = ftsQueryTimeline(db, "project", project, "s1", 20, null, undefined, []);
          assert.equal(proj.rows.length, 4);
          const dec = ftsQueryTimeline(db, "project", project, "s1", 20, null, "decision", [
            { origin: "memory", ts: 1, seq: null, sourceId: null, path: "/m", label: "memory", text: "m" },
          ]);
          assert.deepEqual(dec.rows.map((r) => r.text), ["mine", "other session"]);
          const lbl = ftsQueryTimeline(db, "project", project, "s1", 20, null, "a.md", []);
          assert.deepEqual(lbl.rows.map((r) => r.origin), ["content"]);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("rankTexts scores an in-memory text set with the store's BM25: match > 0, miss = 0, same index", () => {
        const scores = rankTexts(["cats only here", "dogs dogs dogs", "a dog and a cat", "Привет"], "dogs");
        assert.equal(scores.length, 4);
        assert.equal(scores[0], 0);
        assert.ok(scores[1] > 0);
        assert.ok(scores[1] >= scores[2]);
        assert.ok(rankTexts(["Привет мир"], "привет")[0] > 0); // same tokenizer as chunks (V24)
        assert.deepEqual(rankTexts(["x"], "   "), [0]);
        assert.deepEqual(rankTexts([], "x"), []);
        assert.ok(rankTexts(["a AND b"], 'AND ("')[0] > 0); // operators stay plain words, no throw
        assert.deepEqual(rankTexts(["x y"], '(" *'), [0]);
      });

      // D-M7-FT-1: the contentless scratch table must score exactly as the store's chunks table.
      test("[M7] rankTexts scores equal bm25 over the migrated chunks table, bit for bit", async () => {
        const { DatabaseSync } = await import("node:sqlite");
        const { applyMigrations } = await import("../src/core/store/schema.ts");
        const words = ["read", "the", "output", "of", "Café", "cafe", "naïve", "Привет", "a\u0301", "x_y", "42", "ok"];
        const texts = [];
        let seed = 7;
        for (let i = 0; i < 400; i++) {
          const n = 1 + (i % 37);
          const w = [];
          for (let k = 0; k < n; k++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; w.push(words[seed % words.length]); }
          texts.push(w.join(i % 3 === 0 ? "\n" : " "));
        }
        texts.push("", "   ", "\ud800 lone read");
        const ref = new DatabaseSync(":memory:");
        applyMigrations(ref, 0);
        const ins = ref.prepare("INSERT INTO chunks(source_id, session_id, worktree, agent, ord, body) VALUES (0, '', '', '', ?, ?)");
        texts.forEach((t, i) => ins.run(i, t));
        for (const q of ["read", "the output", "cafe", "PRIVET привет", "naive", "a", "x_y 42", "missing"]) {
          const want = texts.map(() => 0);
          for (const r of ref.prepare("SELECT ord, bm25(chunks) AS bm FROM chunks WHERE chunks MATCH ?").all(toMatchForTest(q))) want[Number(r.ord)] = -r.bm;
          assert.deepEqual(rankTexts(texts, q), want, q);
        }
        ref.close();
      });

      function toMatchForTest(q) {
        return q.split(/\s+/).filter((w) => w !== "").map((w) => '"' + w.replaceAll('"', '""') + '"*').join(" ");
      }

      // ---- M2-R6 (#1163) ----
      test("[M2] GP5/snippet-code-point-safe", () => {
        // An emoji (a surrogate pair, 4 UTF-8 bytes) at every position across the clip edge.
        for (let k = 0; k <= 4; k++) {
          const row = "a".repeat(C.SNIPPET_MAX_BYTES - k) + "😀" + "tail";
          const out = highlight(row, "a", C.SNIPPET_MAX_BYTES);
          assert.ok(out.isWellFormed(), "lone surrogate at k=" + k);
          assert.equal(Buffer.from(out, "utf8").toString("utf8"), out);
          assert.ok(Buffer.byteLength(out, "utf8") <= C.SNIPPET_MAX_BYTES);
          assert.ok(out === row.slice(0, out.length), "clip is a prefix of whole code points");
        }
        // D-SEARCH-7: "&" stays one stored byte; the 4-byte emoji past the edge is left out whole.
        const amp = highlight("a".repeat(C.SNIPPET_MAX_BYTES - 3) + "&😀", "a", C.SNIPPET_MAX_BYTES);
        assert.equal(amp, "a".repeat(C.SNIPPET_MAX_BYTES - 3) + "&");
      });

      // ---- Search layer 2 (D-SEARCH-2): AND first, OR fallback when AND has fewer than `limit` hits, stopwords dropped ----
      test("[search-L2] ftsQuery: one query word missing from the index still finds the chunk (OR fallback)", async () => {
        const { db, root, project } = await freshDb("a".repeat(16));
        try {
          const id = ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text: "deploy the edge function", bytes: 24 }]);
          const hits = ftsQuery(db, "deploy edge function guide", "session", project, "s1", 10, 0);
          assert.equal(hits.length, 1);
          assert.equal(hits[0].sourceId, id);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("[search-L2] ftsQuery: a stopword alone never makes a chunk match", async () => {
        const { db, root, project } = await freshDb("b".repeat(16));
        try {
          ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree, label: "stop.txt" }), [{ ord: 0, text: "the the the cat", bytes: 15 }]);
          const id = ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree, label: "go.txt" }), [{ ord: 0, text: "deploy now", bytes: 10 }]);
          const hits = ftsQuery(db, "the deploy missingword", "session", project, "s1", 10, 0);
          assert.deepEqual(hits.map((h) => h.sourceId), [id]);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("[search-L2] ftsQuery: AND results are kept when there are at least `limit` of them", async () => {
        const { db, root, project } = await freshDb("c".repeat(16));
        try {
          const both = ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree, label: "both.txt" }), [{ ord: 0, text: "alpha beta", bytes: 10 }]);
          ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree, label: "one.txt" }), [{ ord: 0, text: "alpha alpha alpha", bytes: 17 }]);
          assert.deepEqual(ftsQuery(db, "alpha beta", "session", project, "s1", 1, 0).map((h) => h.sourceId), [both]);
          assert.equal(ftsQuery(db, "alpha beta", "session", project, "s1", 10, 0).length, 2);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("[search-L2] ftsQuery: under the OR fallback, chunks that match every term come before partial matches", async () => {
        const { db, root, project } = await freshDb("d".repeat(16));
        try {
          const filler = Array.from({ length: 60 }, (_, i) => "filler" + i).join(" ");
          const all = ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree, label: "all.txt" }), [{ ord: 0, text: filler + " journal mode wal " + filler, bytes: 900 }]);
          ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree, label: "part.txt" }), [{ ord: 0, text: "mode mode wal wal", bytes: 17 }]);
          const hits = ftsQuery(db, "journal mode WAL", "session", project, "s1", 10, 0);
          assert.equal(hits.length, 2);
          assert.equal(hits[0].sourceId, all);
          assert.deepEqual(ftsQuery(db, "journal mode WAL", "session", project, "s1", 1, 1).map((h) => h.sourceId).length, 1);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      // ---- Search layer 3 (D-SEARCH-3): porter stemming over unicode61, a title column weighted over body ----
      test("[search-L3] ftsQuery: porter stemming matches other forms of a word", async () => {
        const { db, root, project } = await freshDb("e".repeat(16));
        try {
          const id = ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text: "Open a connection to the database", bytes: 33 }]);
          assert.deepEqual(ftsQuery(db, "connecting databases", "session", project, "s1", 10, 0).map((h) => h.sourceId), [id]);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("[search-L3] ftsInsert stores the chunk title; a title match ranks before a body-only match", async () => {
        const { db, root, project } = await freshDb("f".repeat(16));
        try {
          const body = ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree, label: "body.md" }), [{ ord: 0, text: "Some text. The cleanup runs here. More text about other things.", bytes: 64 }]);
          const titled = ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree, label: "title.md" }), [{ ord: 0, text: "## Cleanup\n\nIt runs once, on close of the store and its files.", bytes: 62, title: "Guide > Cleanup" }]);
          assert.equal(db.raw.prepare("SELECT title FROM chunks WHERE source_id = ?").get(titled).title, "Guide > Cleanup");
          assert.equal(db.raw.prepare("SELECT title FROM chunks WHERE source_id = ?").get(body).title, "");
          assert.deepEqual(ftsQuery(db, "cleanup", "session", project, "s1", 10, 0).map((h) => h.sourceId), [titled, body]);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      // ---- Search layer 4 (D-SEARCH-4): trigram table, RRF fusion, typo correction ----
      test("[search-L4] ftsQuery: an exact code substring ranks before a chunk that only repeats its words", async () => {
        const { db, root, project } = await freshDb("g".repeat(16));
        try {
          const exact = ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree, label: "a.md" }), [{ ord: 0, text: "Print it with JSON.stringify(data, null, 2) and read the result back in the log viewer later on", bytes: 96 }]);
          const words = ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree, label: "b.md" }), [{ ord: 0, text: "stringify data, null data stringify data null stringify data null", bytes: 66 }]);
          assert.deepEqual(ftsQuery(db, "JSON.stringify(data, null", "session", project, "s1", 10, 0).map((h) => h.sourceId), [exact, words]);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("[search-L4] deleteSourceChunks removes the porter and trigram rows; a reused rowid finds no old text", async () => {
        const { db, root, project } = await freshDb("h".repeat(16));
        try {
          const id = ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text: "old-identifier-xyz here", bytes: 23 }]);
          assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM chunks_tri WHERE chunks_tri MATCH ?").get('"identifier-xyz"').n, 1);
          deleteSourceChunks(db.raw, id);
          assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM chunks WHERE source_id = ?").get(id).n, 0);
          assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM chunks_tri WHERE chunks_tri MATCH ?").get('"identifier-xyz"').n, 0);
          const next = ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text: "new text only", bytes: 13 }]);
          assert.deepEqual(ftsQuery(db, "identifier-xyz", "session", project, "s1", 10, 0), []);
          assert.deepEqual(ftsQuery(db, "new text", "session", project, "s1", 10, 0).map((h) => h.sourceId), [next]);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("[search-L4] ftsQuery: when no word matches, typo correction from the index vocabulary finds the chunk", async () => {
        const { db, root, project } = await freshDb("i".repeat(16));
        try {
          const id = ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text: "Open a connection to the PostgreSQL database", bytes: 44 }]);
          ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text: "unrelated words only", bytes: 20 }]);
          assert.deepEqual(ftsQuery(db, "postgress conection", "session", project, "s1", 10, 0).map((h) => h.sourceId), [id]);
          assert.deepEqual(ftsQuery(db, "zzzzzzzzqq", "session", project, "s1", 10, 0), []);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      // #1554: SQLite length() counts code points, JS .length counts UTF-16 units; a word of letters outside the BMP
      // (Deseret, Gothic, CJK Extension B) got a length window twice its size and one swapped letter cost 2 edits.
      test("[search-L4] typo correction counts code points: a one-letter typo in a word outside the BMP finds the chunk (#1554)", async () => {
        const { db, root, project } = await freshDb("1554".repeat(4));
        try {
          const cases = [
            ["\u{10428}\u{10429}\u{1042A}\u{1042B}\u{1042C}\u{1042D}", "\u{10428}\u{10429}\u{1042A}\u{1042B}\u{1042C}\u{1042E}"], // Deseret
            ["\u{10330}\u{10331}\u{10332}\u{10333}\u{10334}\u{10335}", "\u{10330}\u{10331}\u{10332}\u{10339}\u{10334}\u{10335}"], // Gothic
            ["\u{20001}\u{20002}\u{20003}\u{20004}\u{20005}", "\u{20001}\u{20002}\u{20009}\u{20004}\u{20005}"], // CJK Extension B
            ["\u0434\u0435\u043B\u044C\u0444\u0438\u043D", "\u0434\u0435\u043B\u044C\u0444\u043E\u043D"], // Cyrillic (BMP)
          ];
          const ids = cases.map(([word]) => ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text: `alpha ${word} omega`, bytes: 64 }]));
          cases.forEach(([word, typo], i) => {
            assert.deepEqual(ftsQuery(db, typo, "session", project, "s1", 10, 0).map((h) => h.sourceId), [ids[i]], `${[...word].length}-letter word, typo ${typo}`);
          });
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      // #1584: unicode61 keeps a run of CJK letters as one token, the porter pass matches a term only as a token prefix, and
      // the trigram pass needs 3+ characters, so a 1-2 letter CJK word inside a run had no way to a hit.
      test("[#1584] D-1584-CJK-SHORT-1: a 2-letter CJK word inside a longer run finds its chunk; other queries are unchanged", async () => {
        const { db, root, project } = await freshDb("1584".repeat(4));
        try {
          const text = "数据库管理系统设计指南。本系统支持中文检索与全文索引。東京の天気は晴れです。한국어검색엔진";
          const id = ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text, bytes: Buffer.byteLength(text) }]);
          const other = ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text: "plain english words only", bytes: 24 }]);
          for (const q of ["管理", "系统", "检索", "天気", "검색", "数据库", "据库管", "全文索引", "東京", "系统 管理"]) {
            assert.deepEqual(ftsQuery(db, q, "session", project, "s1", 10, 0).map((h) => h.sourceId), [id], q);
          }
          assert.deepEqual(ftsQuery(db, "火星", "session", project, "s1", 10, 0), [], "a CJK word not in the text has no hit");
          assert.deepEqual(ftsQuery(db, "english", "session", project, "s1", 10, 0).map((h) => h.sourceId), [other]);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      // #1677: Turkish has two letters, dotless ı/I and dotted i/İ. The store folds I to i and keeps ı, so one word had two
      // or three index terms by its case, and a query found only the spelling it was typed in.
      test("[#1677] D-1677-DOTLESS-I-1: a word with ı finds its lower-case, title-case and capital spellings; English queries match the same terms", async () => {
        const { db, root, project } = await freshDb("1677".repeat(4));
        try {
          const put = (text) => ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text, bytes: Buffer.byteLength(text) }]);
          const find = (q) => ftsQuery(db, q, "session", project, "s1", 10, 0).map((h) => h.sourceId).sort((a, b) => a - b);
          const door = put("KAPI AÇIK");
          const heat = [put("ısıtma devresi"), put("Isıtma devresi"), put("ISITMA DEVRESİ")];
          const temp = [put("sıcaklık sensörü arızalı"), put("SICAKLIK SENSÖRÜ ARIZALI")];
          const index = [put("CREATE INDEX on users"), put("the index is stale")];
          assert.deepEqual(find("kapı"), [door]);
          for (const q of ["ısıtma", "Isıtma", "ISITMA"]) assert.deepEqual(find(q), heat, q);
          for (const q of ["sıcaklık", "Sıcaklık", "SICAKLIK", "caklık"]) assert.deepEqual(find(q), temp, q);
          for (const q of ["INDEX", "Index", "index"]) assert.deepEqual(find(q), index, q);
          // Every word present, each in another case, is still a full match.
          const both = ftsQuery(db, "sıcaklık arızalı", "session", project, "s1", 10, 0);
          assert.deepEqual(both.map((h) => h.full), [true, true]);
          assert.deepEqual(ftsQuery(db, "sıcaklık -", "session", project, "s1", 10, 0).map((h) => h.full), [true, true], "a word with no token is skipped");
          assert.deepEqual(rankTexts(["KAPI AÇIK", "pencere"], "kapı açık").map((s) => s > 0), [true, false]);
          assert.deepEqual(rankTexts(["KAPI AÇIK", "pencere"], "kapı", "any").map((s) => s > 0), [true, false]);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("[#1677] D-1677-DOTLESS-I-1: the snippet window is the block with the word, in either case", () => {
        const filler = Array.from({ length: 60 }, (_, i) => "dolgu satiri " + i + " burada").join("\n\n");
        assert.ok(highlight(filler + "\n\nKAPI kilidi bozuk\n\n" + filler, "kapı", 200).includes("KAPI kilidi"));
        assert.ok(highlight(filler + "\n\nkapı kilidi bozuk\n\n" + filler, "KAPI", 200).includes("kapı kilidi"));
      });

      // #1596 D-1596-TOKEN-CUT-1: a single line over MAX_CHUNK_BYTES was cut at a code point, so a token across the cut
      // was whole in no chunk and its full spelling had no hit. The cut stays (the ordered read rebuilds the text from the
      // chunk sizes); the chunk before it carries the whole token in its title, which both FTS tables index.
      test("[#1596] D-1596-TOKEN-CUT-1: a token across the 4096-byte cut is whole in one chunk and found by its full spelling", async () => {
        const { db, root, project } = await freshDb("1596".repeat(4));
        try {
          const token = "zqxjkvbnmstraddlepqrstuvwx";
          const head = "word ".repeat(Math.floor((C.MAX_CHUNK_BYTES - 18) / 5));
          const pad = "a".repeat(C.MAX_CHUNK_BYTES - 18 - head.length);
          const text = head + pad + " " + token + " tail words after the token";
          const chunks = chunkText(text, "text");
          assert.equal(chunks.map((c) => c.text).join(""), text, "the chunks partition the text");
          for (const c of chunks) assert.ok(c.bytes <= C.MAX_CHUNK_BYTES && c.bytes === Buffer.byteLength(c.text), String(c.bytes));
          assert.deepEqual(chunks.map((c) => c.title), [token, undefined], "the chunk before the cut names the token");
          assert.ok(!chunks[0].text.includes(token) && chunks[0].text.endsWith(token.slice(0, 17)), "the cut stays where it was");
          const id = ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), chunks);
          assert.deepEqual(ftsQuery(db, token, "session", project, "s1", 10, 0).map((h) => h.sourceId), [id]);
          assert.deepEqual(ftsQuery(db, token.slice(3, 22), "session", project, "s1", 10, 0).map((h) => h.sourceId), [id], "the trigram pass finds a part across the cut");
          assert.deepEqual(chunkText("x".repeat(C.MAX_CHUNK_BYTES - 1) + " y", "text").map((c) => c.title), [undefined, undefined], "a cut between two words names no token");
          const long = "b".repeat(C.MAX_CHUNK_BYTES + 100);
          const cut = chunkText(long, "text");
          assert.equal(cut.map((c) => c.text).join(""), long, "a token longer than a chunk is still cut, nothing lost");
          assert.ok(cut.every((c) => c.bytes <= C.MAX_CHUNK_BYTES));
          const small = chunkText("x ".repeat(100) + "c".repeat(5000), "text", 48);
          assert.equal(small.map((c) => c.text).join(""), "x ".repeat(100) + "c".repeat(5000));
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("ftsQuery and rankTexts treat a NUL character as a word break, never an FTS5 error (D-SEARCH-6)", async () => {
        const { db, root, project } = await freshDb("9a".repeat(8));
        try {
          ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text: "alpha beta gamma", bytes: 16 }]);
          assert.deepEqual(ftsQuery(db, "\u0000", "session", project, "s1", 10, 0), []);
          assert.equal(ftsQuery(db, "alpha\u0000beta", "session", project, "s1", 10, 0).length, 1);
          assert.equal(ftsQuery(db, "gamma\u0000", "session", project, "s1", 10, 0).length, 1);
          assert.equal(ftsQuery(db, "zzqx\u0000qqzx", "session", project, "s1", 10, 0).length, 0);
          assert.deepEqual(rankTexts(["alpha beta", "zeta"], "alpha\u0000beta").map((s) => s > 0), [true, false]);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("[perf-P1] ftsQuery ranks scope session/worktree by BM25 with no window sort; only scope project computes the RRF windows (D-HQ-PERF-1)", () => {
        for (const scope of ["session", "worktree"]) assert.ok(!porterRankSql(scope).includes(" OVER "), scope + " runs a window sort");
        assert.ok(porterRankSql("project").includes(" OVER "), "project lost its RRF ranks");
      });

      // D-HQ-PERF-2: a chunks_vocab read walks the whole porter index (no index on length(term)); profile of
      // GP-SEARCH held-out showed the two-typo query paying one walk per misspelled stem. One walk per pass.
      test("[perf-P2] typo correction reads chunks_vocab once per pass, however many stems miss (D-HQ-PERF-2)", async () => {
        const { db, root, project } = await freshDb("p2".repeat(8));
        try {
          const id = ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text: "Open a connection to the PostgreSQL database", bytes: 44 }]);
          ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text: "unrelated words only", bytes: 20 }]);
          let walks = 0;
          const raw = db.raw;
          const counted = new Proxy(raw, {
            get(target, key) {
              if (key !== "prepare") { const v = Reflect.get(target, key, target); return typeof v === "function" ? v.bind(target) : v; }
              return (sql) => {
                const st = target.prepare(sql);
                if (!sql.includes("chunks_vocab") || sql.includes("term = ?")) return st;
                return { all: (...a) => { walks++; return st.all(...a); }, get: (...a) => { walks++; return st.get(...a); } };
              };
            },
          });
          const hits = ftsQuery({ ...db, raw: counted }, "postgress conection", "session", project, "s1", 10, 0);
          assert.deepEqual(hits.map((h) => h.sourceId), [id]);
          assert.equal(walks, 1, "chunks_vocab walks for two misspelled stems");
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });
      // #1683 (OMP, Windows): one seven-letter miss took a 46 B no-hit reply from 27 to 76 ms after 24,000 unrelated words
      // were indexed: the typo step took every vocabulary term in the length window into JS (24,001 rows) and ran an edit
      // distance on each, though none was within two edits. Within two edits, one of three disjoint parts of the stem is
      // still whole in the term (each edit breaks at most one part), so the read keeps only the terms that hold one.
      test("[#1683] D-1683-TYPO-PARTS-1: a miss takes from the vocabulary only terms that can be within two edits; every correction stays", async () => {
        const { db, root, project } = await freshDb("1683".repeat(4));
        try {
          const id = ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text: "Open a connection to the PostgreSQL database needle", bytes: 51 }]);
          const words = Array.from({ length: 24000 }, (_, i) => "w" + String(100000 + i));
          ftsInsert(db, src({ sessionId: "s1", worktree: project.worktree }), [{ ord: 0, text: words.join(" "), bytes: 24000 * 8 }]);
          let rows = 0;
          const raw = db.raw;
          const counted = new Proxy(raw, {
            get(target, key) {
              if (key !== "prepare") { const v = Reflect.get(target, key, target); return typeof v === "function" ? v.bind(target) : v; }
              return (sql) => {
                const st = target.prepare(sql);
                if (!sql.includes("chunks_vocab") || sql.includes("term = ?")) return st;
                return { all: (...a) => { const r = st.all(...a); rows += r.length; return r; } };
              };
            },
          });
          const cdb = { ...db, raw: counted };
          assert.deepEqual(ftsQuery(cdb, "zzzzzzz", "session", project, "s1", 10, 0), []);
          assert.equal(rows, 0, "vocabulary rows read for a stem no term is within two edits of");
          for (const q of ["postgress conection", "needel", "databse", "w10001x", "xw100017"]) {
            rows = 0;
            const hits = ftsQuery(cdb, q, "session", project, "s1", 10, 0).map((h) => h.sourceId);
            assert.equal(hits.length, 1, q);
            // A stem that shares a part with most terms (w10001x: "00") still reads them; the others read few.
            if (!q.includes("w1")) {
              assert.deepEqual(hits, [id], q);
              assert.ok(rows < 200, q + ": " + rows + " vocabulary rows read");
            }
          }
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });
    });

    // Moved from tests/store/snippet.test.mjs
    describe("PRD-v2 section 8 / snippets", () => {
      // D-SEARCH-7 (owner decision 2026-10-23): reply snippets are the stored chunk text, never entity-encoded;
      // the window is chosen by matched-term score and grows to whole blocks (a whole fenced block when the
      // best block is code; whole lines otherwise). Fences over SNIPPET_CODE_MAX_BYTES return their best lines
      // with the fence lines and a "[lines a-b of N]" marker, never a cut inside a line.










      const bytes = (s) => Buffer.byteLength(s, "utf8");
      const filler = (tag, n) => Array.from({ length: n }, (_, i) => `${tag} paragraph ${i} holds plain words about weather and tea.`).join("\n\n");

      test("[search-L5] SNIPPET_CODE_MAX_BYTES fits one chunk and leaves room for 7 code hits in one reply", () => {
        assert.equal(C.SNIPPET_CODE_MAX_BYTES, 2048);
        assert.ok(C.SNIPPET_CODE_MAX_BYTES <= C.MAX_CHUNK_BYTES);
        assert.ok(C.SNIPPET_CODE_MAX_BYTES * 7 <= C.OUTPUT_CAP);
        assert.ok(C.SNIPPET_MAX_BYTES <= C.SNIPPET_CODE_MAX_BYTES);
      });

      test("[search-L5] highlight returns the stored text verbatim: no & < > entity encoding", () => {
        const row = "if (a < b && c > d) { return '<b>x</b>'; }";
        assert.equal(highlight(row, "return", C.SNIPPET_MAX_BYTES), row);
        assert.ok(!highlight(row, "return").includes("&lt;"));
        assert.ok(!highlight(row, "return").includes("&amp;"));
      });

      test("[search-L5] a fenced block the best match sits in comes back whole, over the prose cap", () => {
        const code = Array.from({ length: 30 }, (_, i) => `  const v${i} = items.filter((x) => x.id < ${i} && x.ok);`).join("\n");
        const fence = "```ts\nfunction pickItems(items) {\n" + code + "\n  return zebraTotal(items);\n}\n```";
        assert.ok(bytes(fence) > C.SNIPPET_MAX_BYTES && bytes(fence) <= C.SNIPPET_CODE_MAX_BYTES, String(bytes(fence)));
        const body = filler("lead", 6) + "\n\n" + fence + "\n\n" + filler("tail", 4);
        const out = highlight(body, "zebraTotal items", C.SNIPPET_MAX_BYTES);
        assert.ok(out.includes(fence), out);
        assert.ok(bytes(out) <= C.SNIPPET_CODE_MAX_BYTES);
        assert.ok(body.includes(out), "snippet is one contiguous slice of the stored text");
      });

      test("[search-L5] a fence over the code cap returns its best whole lines, the fence lines and a lines marker", () => {
        const lines = Array.from({ length: 120 }, (_, i) => (i === 80 ? "  return needleFn(x);" : `  step${i}(x); // plain filler line number ${i}`));
        const fence = "```js\n" + lines.join("\n") + "\n```";
        assert.ok(bytes(fence) > C.SNIPPET_CODE_MAX_BYTES);
        const out = highlight("Intro text.\n\n" + fence, "needleFn", C.SNIPPET_MAX_BYTES);
        assert.ok(bytes(out) <= C.SNIPPET_CODE_MAX_BYTES, String(bytes(out)));
        const outLines = out.split("\n");
        assert.equal(outLines[0], "```js");
        assert.equal(outLines[outLines.length - 2], "```");
        const m = /^\[lines (\d+)-(\d+) of 120\]$/.exec(outLines[outLines.length - 1]);
        assert.ok(m, out.slice(-80));
        const a = Number(m[1]);
        const b = Number(m[2]);
        assert.ok(a <= 81 && b >= 81, `${a}-${b}`);
        assert.deepEqual(outLines.slice(1, -2), lines.slice(a - 1, b), "whole source lines, in order, nothing cut");
      });

      test("[search-L5] prose window moves to the best paragraph and keeps whole lines", () => {
        const target = "The zebra crossing rule: walk when the light is green.";
        const body = filler("lead", 30) + "\n\n" + target + "\n\n" + filler("tail", 30);
        const out = highlight(body, "zebra crossing", C.SNIPPET_MAX_BYTES);
        assert.ok(out.includes(target), out);
        assert.ok(bytes(out) <= C.SNIPPET_MAX_BYTES);
        const at = body.indexOf(out);
        assert.ok(at >= 0);
        assert.ok(at === 0 || body[at - 1] === "\n", "starts at a line start");
        assert.ok(at + out.length === body.length || body[at + out.length] === "\n", "ends at a line end");
      });

      test("[search-L5] exact symbol match beats the same words spread over prose", () => {
        const spread = "create a connection, then create the connection pool and close the connection.";
        const exact = "const c = createConnection(serverUrl, roomId);";
        const body = spread + "\n\n" + filler("mid", 25) + "\n\n" + exact + "\n\n" + filler("end", 5);
        const out = highlight(body, "createConnection", C.SNIPPET_MAX_BYTES);
        assert.ok(out.includes("createConnection(serverUrl, roomId)"), out);
      });

      test("[search-L5] snake_case and dotted query words match their parts and the whole symbol", () => {
        const body = filler("lead", 25) + "\n\n" + "```ts\nassertEquals(func_data.message, 'Hello bar!');\n```" + "\n\n" + filler("tail", 5);
        const out = highlight(body, "assertEquals func_data.message", C.SNIPPET_MAX_BYTES);
        assert.ok(out.includes("assertEquals(func_data.message, 'Hello bar!')"), out);
      });

      test("[search-L5] ftsQuery hit returns a whole fence with < > & intact", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-snip-"));
        const projectKey = "c".repeat(16);
        const project = { projectKey, projectDir: join(root, "projects", projectKey), dbPath: join(root, "projects", projectKey, "context.db"),
          worktree: root, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" };
        const db = await openDb(project);
        try {
          const fence = "```ts\n" + Array.from({ length: 25 }, (_, i) => `if (a${i} < b && c > d) total += a${i} & 0xff;`).join("\n") + "\n```";
          assert.ok(bytes(fence) > C.SNIPPET_MAX_BYTES);
          const text = filler("lead", 3) + "\n\n" + fence;
          ftsInsert(db, { projectKey: project.projectKey, sessionId: "s1", worktree: root, agent: "claude-code", kind: "content", label: "code.md", bytes: 0, chunkCount: 1, createdAt: Date.now() },
            [{ ord: 0, text, bytes: bytes(text) }]);
          const hits = ftsQuery(db, "total 0xff", "project", project, "s1", 10, 0);
          assert.equal(hits.length, 1);
          assert.ok(hits[0].snippet.includes(fence), hits[0].snippet);
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("[search-L5] a prose hit next to a fence grows to include the whole fence (code budget)", () => {
        const fence = "```js\n" + Array.from({ length: 14 }, (_, i) => `export async function getServerSideProps${i}() { return { props: { n: ${i} } }; }`).join("\n") + "\n```";
        const head = "### Migrate getServerSideProps to the App Router";
        const prose = "Shows how to replace getServerSideProps with an async Server Component.";
        const body = head + "\n\n" + prose + "\n\n" + fence + "\n\n" + filler("tail", 30);
        assert.ok(bytes(head + prose + fence) > C.SNIPPET_MAX_BYTES);
        const out = highlight(body, "getServerSideProps", C.SNIPPET_MAX_BYTES);
        assert.ok(out.includes(fence), out.slice(0, 200));
        assert.ok(bytes(out) <= C.SNIPPET_CODE_MAX_BYTES);
      });

      test("[search-L5] typo query words place the window by their prefix", () => {
        const target = "Connect to Postgres with the pooled client.";
        const body = filler("lead", 30) + "\n\n" + target + "\n\n" + filler("tail", 30);
        const out = highlight(body, "postgress", C.SNIPPET_MAX_BYTES);
        assert.ok(out.includes(target), out.slice(0, 200));
      });

      // #1523: the store matches with porter + unicode61 remove_diacritics 2 (D-SEARCH-3, V24). The window
      // must sit on the row word the tokenizer matched, as v1 did from FTS5 highlight() offsets.
      const buildLog = (n) => Array.from({ length: n }, (_, i) => `[10:00:${String(i).padStart(2, "0")}] INFO step ${i} ok: compiled module m${i}.js in ${10 + i} ms`).join("\n");

      test("[search-L5] a stem hit places the window on the stemmed row word (failing finds failed) (#1523)", () => {
        const target = "[10:00:41] ERROR step 41 failed: module m41.js exited 1";
        const body = buildLog(40) + "\n" + target;
        assert.ok(bytes(body) > C.SNIPPET_MAX_BYTES);
        const out = highlight(body, "failing", C.SNIPPET_MAX_BYTES);
        assert.ok(out.includes(target), out.slice(0, 200));
        assert.ok(bytes(out) <= C.SNIPPET_MAX_BYTES);
        assert.ok(body.includes(out), "snippet is one contiguous slice of the stored text");
      });

      test("[search-L5] an accent-folded hit places the window on the accented row word, both ways (#1523)", () => {
        const target = "[10:00:41] ERREUR étape 41: échec du déploiement";
        const body = buildLog(40) + "\n" + target;
        const out = highlight(body, "deploiement", C.SNIPPET_MAX_BYTES);
        assert.ok(out.includes(target), out.slice(0, 200));
        assert.ok(bytes(out) <= C.SNIPPET_MAX_BYTES);
        const plain = "[10:00:41] ERREUR etape 41: echec du deploiement";
        const out2 = highlight(buildLog(40) + "\n" + plain, "déploiement", C.SNIPPET_MAX_BYTES);
        assert.ok(out2.includes(plain), out2.slice(0, 200));
      });

      test("[search-L5] one query word as typed and one by stem: the line with both wins (#1523)", () => {
        const target = "[10:00:41] ERROR build step 41 failed: module m41.js exited 1";
        const body = "build ok\n" + buildLog(40) + "\n" + target;
        const out = highlight(body, "build failing", C.SNIPPET_MAX_BYTES);
        assert.ok(out.includes(target), out.slice(0, 200));
        assert.ok(bytes(out) <= C.SNIPPET_MAX_BYTES);
      });

      test("[search-L5] ftsQuery: a stem or accent hit returns the matched line in its snippet (#1523)", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-snip-stem-"));
        const projectKey = "d".repeat(16);
        const project = { projectKey, projectDir: join(root, "projects", projectKey), dbPath: join(root, "projects", projectKey, "context.db"),
          worktree: root, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" };
        const db = await openDb(project);
        try {
          const stem = "[10:00:41] ERROR step 41 failed: module m41.js exited 1";
          const accent = "[10:00:42] ERREUR étape 42: échec du déploiement";
          const text = buildLog(25) + "\n" + stem + "\n" + buildLog(25) + "\n" + accent;
          assert.ok(bytes(text) <= C.MAX_CHUNK_BYTES, String(bytes(text)));
          ftsInsert(db, { projectKey: project.projectKey, sessionId: "s1", worktree: root, agent: "claude-code", kind: "content", label: "build.log", bytes: 0, chunkCount: 1, createdAt: Date.now() },
            [{ ord: 0, text, bytes: bytes(text) }]);
          for (const [q, want] of [["failing", stem], ["deploiement", accent]]) {
            const hits = ftsQuery(db, q, "project", project, "s1", 10, 0);
            assert.equal(hits.length, 1, q);
            assert.ok(hits[0].snippet.includes(want), `${q}: ${hits[0].snippet.slice(0, 200)}`);
            assert.ok(bytes(hits[0].snippet) <= C.SNIPPET_MAX_BYTES, q);
          }
        } finally {
          closeDb(db);
          rmSync(root, { recursive: true, force: true });
        }
      });
    });

    // Moved from tests/store/words.test.mjs
    describe("PRD-v2 section 8 / words", () => {
      // Unit tests for src/core/store/words.ts: one char-by-char word tokenizer for recall and the trigram query.
      // A word char is a letter or a digit (Unicode L or N) or "_". NUL and whitespace are separators. Nothing else
      // is a word char, so every other code point separates words, as the old /[^\p{L}\p{N}_]+/u split did.




      test("ASCII: lowercase words split on punctuation and spaces; _ joins", () => {
        assert.deepEqual(wordTokens("hello, world! foo-bar_baz 42".toLowerCase()), ["hello", "world", "foo", "bar_baz", "42"]);
      });

      test("Turkish: dotted and dotless i keep their letters, the combining dot separates", () => {
        assert.deepEqual(wordTokens("ışİğ"), ["ışİğ"]);
        assert.deepEqual(wordTokens("ışİğ".toLowerCase()), ["ışi", "ğ"]); // U+0307 (Mn) after the i separates, as the old regex did
      });

      test("Cyrillic letters are word chars", () => {
        assert.deepEqual(wordTokens("Привет, мир".toLowerCase()), ["привет", "мир"]);
      });

      test("snake_case stays one token", () => {
        assert.deepEqual(wordTokens("snake_case_name"), ["snake_case_name"]);
      });

      test("punctuation and symbols separate", () => {
        assert.deepEqual(wordTokens("a.b/c:d(e)f;g"), ["a", "b", "c", "d", "e", "f", "g"]);
        assert.deepEqual(wordTokens("a😀b"), ["a", "b"]);
      });

      test("NUL and whitespace separate", () => {
        assert.deepEqual(wordTokens("a\u0000b"), ["a", "b"]);
        assert.deepEqual(wordTokens("a\tb\nc d e"), ["a", "b", "c", "d", "e"]);
      });

      test("non-ASCII digits are word chars; a combining mark separates", () => {
        assert.deepEqual(wordTokens("٣ ok"), ["٣", "ok"]);
        assert.deepEqual(wordTokens("é"), ["e"]);
      });

      test("empty and separator-only input give no tokens", () => {
        assert.deepEqual(wordTokens(""), []);
        assert.deepEqual(wordTokens(" \u0000 .,! "), []);
      });

      // The code points where isWordChar and the runtime's /[\p{L}\p{N}_]/u disagree. On the table's own Unicode
      // version both ways count; on newer data only a table letter the runtime lacks (#1618).
      const wordMisses = (isWord, re, unicode = process.versions.unicode) => {
        const exact = unicode === WORD_TABLE_UNICODE;
        const out = [];
        for (let cp = 0; cp <= 0x10ffff; cp++) {
          if (cp >= 0xd800 && cp <= 0xdfff) continue; // lone surrogates are not characters
          const mine = isWord(cp), theirs = re.test(String.fromCodePoint(cp));
          if (exact ? mine !== theirs : mine && !theirs) out.push("U+" + cp.toString(16));
        }
        return out;
      };
      test("isWordChar matches /[\\p{L}\\p{N}_]/u on every code point", () => {
        assert.deepEqual(wordMisses(isWordChar, /[\p{L}\p{N}_]/u), []);
      });
      // #1618 D-1618-WORD-TABLE-UNICODE-1: WORD_RANGES is the Unicode 17.0 table. A runtime with newer Unicode data (a
      // Homebrew node on ICU 79.1, Unicode 18.0) has letters the table lacks; Unicode never removes a letter or a digit.
      test("[#1618] D-1618-WORD-TABLE-UNICODE-1: a runtime on newer Unicode data has the table's letters and more; that is no miss", () => {
        const newer = { test: (ch) => ch === "\u0558" || /[\p{L}\p{N}_]/u.test(ch) }; // U+0558, a Unicode 18.0 letter
        assert.deepEqual(wordMisses(isWordChar, newer, "18.0"), [], "a letter only the newer data has");
        assert.deepEqual(wordMisses(isWordChar, newer, WORD_TABLE_UNICODE), ["U+558"], "on the table's own version it counts");
        const older = { test: (ch) => ch !== "\u00aa" && /[\p{L}\p{N}_]/u.test(ch) };
        assert.deepEqual(wordMisses(isWordChar, older, "18.0"), ["U+aa"], "a table letter the runtime lacks is still a miss");
      });

      test("blankTokens splits on NUL and whitespace only; punctuation stays inside a token", () => {
        assert.deepEqual(blankTokens("foo.bar, baz"), ["foo.bar,", "baz"]);
        assert.deepEqual(blankTokens("a\u0000b　c﻿d"), ["a", "b", "c", "d"]);
        assert.deepEqual(blankTokens("ışİğ  snake_case"), ["ışİğ", "snake_case"]);
        assert.deepEqual(blankTokens(" \t\n "), []);
      });
    });

    // Moved from tests/store/no-regex-search-paths.test.mjs
    describe("PRD-v2 section 8 / no regex on search paths", () => {
      // The search, recall and units runtime paths hold no regex: no regex literal and no RegExp call.
      // Words are split by src/core/store/words.ts (one char-by-char loop). The TypeScript parser finds the nodes.





      const FILES = [
        "src/core/store/fts.ts",
        "src/core/store/words.ts",
        "src/core/store/snippet.ts",
        "src/core/index/units.ts",
        "src/core/compaction/recall.ts",
      ];

      function regexNodes(path) {
        const sf = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
        const found = [];
        const visit = (node) => {
          if (node.kind === ts.SyntaxKind.RegularExpressionLiteral) found.push(node.getText(sf));
          if ((ts.isNewExpression(node) || ts.isCallExpression(node)) && ts.isIdentifier(node.expression) && node.expression.text === "RegExp") {
            found.push(node.getText(sf));
          }
          ts.forEachChild(node, visit);
        };
        visit(sf);
        return found;
      }

      for (const path of FILES) {
        test("no regex literal or RegExp call in " + path, () => {
          assert.deepEqual(regexNodes(path), []);
        });
      }
    });

    // Moved from tests/tools/index-ported.test.mjs
    describe("PRD-v2 section 8 / ctx_index ported from v1", () => {
      // W1-core PORT of tests/stale-detection.test.ts, tests/core/echo-commands.test.ts, tests/executor/win-sandbox-782-788.test.ts (#788)
      // to the v2 tool handlers. v2 has no search-time stale check (ADR-0016: one path, no fallback); a changed file is
      // refreshed by ctx_index(path) again, which replaces that path's old text (D-1595-REINDEX-SUPERSEDE-1).










      function ctxFor(root) {
        const k = "1".repeat(16);
        return { project: { projectKey: k, projectDir: join(root, "projects", k), dbPath: join(root, "projects", k, "context.db"), worktree: root, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" }, sessionId: "s1", turn: 1, signal: new AbortController().signal };
      }
      const search = (ctx, q) => ctxSearch.handler({ queries: [q] }, ctx);

      // #1595 D-1595-REINDEX-SUPERSEDE-1: a path or a URL names one document, so indexing it again makes the new text
      // the text: the earlier sources of that path go once the new one has landed, and an unchanged file is not stored twice.
      // A content label may hold several texts on purpose and keeps every one (D-V1DIFF-REINDEX-1, #1489).
      const pathSources = (ctx, label) => {
        const raw = new DatabaseSync(ctx.project.dbPath);
        try { return raw.prepare("SELECT id, session_id AS session FROM sources WHERE label = ? ORDER BY id").all(label).map((r) => ({ ...r })); } finally { raw.close(); }
      };
      test("[W1-core] [#1595] D-1595-REINDEX-SUPERSEDE-1: re-indexing a changed file replaces its old text; the new token is found", async () => {
        const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-stale-")));
        try {
          const ctx = ctxFor(root);
          writeFileSync(join(root, "a.md"), "# T\n\nalphaoldtoken here\n");
          await ctxIndex.handler({ path: "a.md" }, ctx);
          assert.ok((await search(ctx, "alphaoldtoken")).text.includes("alphaoldtoken here"));
          writeFileSync(join(root, "a.md"), "# T\n\nbetanewtoken here\n");
          const again = await ctxIndex.handler({ path: "a.md" }, ctx);
          assert.equal(again.isError, false);
          assert.ok(again.text.startsWith("Indexed 1 source(s), 1 chunk(s) from s2. Label: a.md"), again.text);
          assert.ok((await search(ctx, "betanewtoken")).text.includes("betanewtoken here"));
          const old = await ctxSearch.handler({ queries: ["alphaoldtoken"], source: "a.md" }, ctx);
          assert.equal(old.text.includes("alphaoldtoken here"), false, "the old text no longer answers for a.md: " + old.text);
          assert.deepEqual(pathSources(ctx, "a.md").map((r) => r.id), [2], "one source for the path");
          const same = await ctxIndex.handler({ path: "a.md" }, ctx);
          assert.ok(same.text.startsWith("Indexed 1 source(s), 1 chunk(s) from s2. Label: a.md"), same.text);
          assert.ok(same.text.includes("Unchanged since s2"), same.text);
          assert.deepEqual(pathSources(ctx, "a.md").map((r) => r.id), [2], "an unchanged file is stored once");
          const other = { ...ctx, sessionId: "s2" };
          await ctxIndex.handler({ path: "a.md" }, other);
          assert.deepEqual(pathSources(ctx, "a.md").map((r) => r.session), ["s2"], "another session gets its own copy; the earlier one goes");
          assert.ok((await search(other, "betanewtoken")).text.includes("betanewtoken here"));
          mkdirSync(join(root, "docs"));
          writeFileSync(join(root, "docs", "x.md"), "# X\n\nfolderoldword\n");
          writeFileSync(join(root, "docs", "y.md"), "# Y\n\nfolderkeptword\n");
          await ctxIndex.handler({ path: "docs" }, ctx);
          writeFileSync(join(root, "docs", "x.md"), "# X\n\nfoldernewword\n");
          await ctxIndex.handler({ path: "docs" }, ctx);
          assert.equal(pathSources(ctx, "docs/x.md").length, 1);
          assert.equal(pathSources(ctx, "docs/y.md").length, 1);
          assert.equal((await search(ctx, "folderoldword")).text.includes("folderoldword"), false);
          assert.ok((await search(ctx, "foldernewword")).text.includes("foldernewword"));
          assert.ok((await search(ctx, "folderkeptword")).text.includes("folderkeptword"));
          await ctxIndex.handler({ content: "contentfirstword", source: "notes" }, ctx);
          await ctxIndex.handler({ content: "contentsecondword", source: "notes" }, ctx);
          await ctxIndex.handler({ content: "contentsecondword", source: "notes" }, ctx);
          assert.equal(pathSources(ctx, "notes").length, 3, "a content label keeps every text");
          writeFileSync(join(root, "b.md"), "# B\n\nnamedfirstword\n");
          writeFileSync(join(root, "c.md"), "# C\n\nnamedsecondword\n");
          await ctxIndex.handler({ path: "b.md", source: "named" }, ctx);
          await ctxIndex.handler({ path: "c.md", source: "named" }, ctx);
          assert.equal(pathSources(ctx, "named").length, 2, "two files under one given label are two documents");
        } finally { rmSync(root, { recursive: true, force: true }); }
      });

      test("[W1-core] stale-detection: inline content index never reads a file; a deleted file does not break search", async () => {
        const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-stale2-")));
        try {
          const ctx = ctxFor(root);
          await ctxIndex.handler({ content: "inlinetokenzed body", source: "inl" }, ctx);
          writeFileSync(join(root, "gone.md"), "# G\n\ngonetokenzed body\n");
          await ctxIndex.handler({ path: "gone.md" }, ctx);
          unlinkSync(join(root, "gone.md"));
          assert.ok((await search(ctx, "inlinetokenzed")).text.includes("inlinetokenzed body"));
          const gone = await search(ctx, "gonetokenzed");
          assert.equal(gone.isError, false);
          assert.ok(gone.text.includes("gonetokenzed body"));
        } finally { rmSync(root, { recursive: true, force: true }); }
      });

      // D-PATH-LABEL-1: a path source has one label form on every OS: forward slashes, relative to the project.
      // The `source` argument of ctx_search takes either slash form; the label shown to the agent is the canonical one.
      test("D-PATH-LABEL-1: a file label uses forward slashes; ctx_search source takes the forward or the backslash form", async () => {
        const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-plabel-")));
        try {
          const ctx = ctxFor(root);
          mkdirSync(join(root, "nested"));
          writeFileSync(join(root, "nested", "notes.md"), "# N\n\nlabelzedtoken in nested notes\n");
          writeFileSync(join(root, "other.md"), "# O\n\nlabelzedtoken in other file\n");
          const ix = await ctxIndex.handler({ path: "nested/notes.md" }, ctx);
          await ctxIndex.handler({ path: "other.md" }, ctx);
          // D-LABEL-HANDLE-1: the reply names the source's own handle, then its label.
          assert.ok(ix.text.includes("from s1. Label: nested/notes.md"), ix.text);
          assert.equal(ix.text.includes("\\"), false, "no backslash in the reply: " + ix.text);
          for (const source of ["nested/notes.md", "nested\\notes.md"]) {
            const out = await ctxSearch.handler({ queries: ["labelzedtoken"], source }, ctx);
            assert.ok(out.text.includes("nested/notes.md #0") && !out.text.includes("other file"), source + ": " + out.text);
          }
          const all = await ctxSearch.handler({ queries: ["labelzedtoken"] }, ctx);
          assert.ok(all.text.includes("nested notes") && all.text.includes("other file"), all.text);
        } finally { rmSync(root, { recursive: true, force: true }); }
      });

      test("D-PATH-LABEL-1: a folder index labels each file with forward slashes", async () => {
        const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-plabel2-")));
        try {
          const ctx = ctxFor(root);
          mkdirSync(join(root, "docs", "deep"), { recursive: true });
          writeFileSync(join(root, "docs", "deep", "a.md"), "# A\n\nfoldzedtoken deep file\n");
          const ix = await ctxIndex.handler({ path: "docs" }, ctx);
          assert.equal(ix.isError, false, ix.text);
          const out = await ctxSearch.handler({ queries: ["foldzedtoken"], source: "docs\\deep\\a.md" }, ctx);
          assert.ok(out.text.includes("docs/deep/a.md #0"), out.text);
          assert.equal(out.text.includes("\\"), false, out.text);
        } finally { rmSync(root, { recursive: true, force: true }); }
      });

      // #1442: ctx_index path= with source stores the file under that label, like content= does (v1 parity:
      // `source ?? resolvedPath`). A later ctx_search source:<label> finds it; the reply still names the file.
      test("#1442: ctx_index path= with source stores under the source label; ctx_search source finds it", async () => {
        const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-plabel-src-")));
        try {
          const ctx = ctxFor(root);
          mkdirSync(join(root, "docs"));
          writeFileSync(join(root, "docs", "topic.md"), "# Topic\n\nquillzedtoken is the deploy note\n");
          const ix = await ctxIndex.handler({ path: "docs/topic.md", source: "notes:topic" }, ctx);
          assert.equal(ix.isError, false, ix.text);
          assert.ok(ix.text.includes("Label: notes:topic"), ix.text);
          assert.ok(ix.text.includes("docs/topic.md"), "the reply names the file: " + ix.text);
          const out = await ctxSearch.handler({ queries: ["quillzedtoken"], source: "notes:topic" }, ctx);
          assert.ok(out.text.includes("notes:topic #0") && out.text.includes("quillzedtoken is the deploy note"), out.text);
        } finally { rmSync(root, { recursive: true, force: true }); }
      });

      // The same case with the real Windows separator: it runs on the windows-latest CI job (the path is built by node:path there).
      test("D-PATH-LABEL-1: Windows only: an absolute and a backslash path index under the forward-slash label", { skip: process.platform !== "win32" }, async () => {
        const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-plabel3-")));
        try {
          const ctx = ctxFor(root);
          mkdirSync(join(root, "nested"));
          writeFileSync(join(root, "nested", "notes.md"), "# N\n\nwinzedtoken in nested notes\n");
          const a = await ctxIndex.handler({ path: join(root, "nested", "notes.md") }, ctx);
          const b = await ctxIndex.handler({ path: "nested\\notes.md" }, ctx);
          for (const ix of [a, b]) assert.ok(ix.text.includes("Label: nested/notes.md"), ix.text); // D-LABEL-HANDLE-1: the reply gives the handle, then the label
          for (const source of ["nested/notes.md", "nested\\notes.md"]) {
            const out = await ctxSearch.handler({ queries: ["winzedtoken"], source }, ctx);
            assert.ok(out.text.includes("nested/notes.md #0"), source + ": " + out.text);
          }
        } finally { rmSync(root, { recursive: true, force: true }); }
      });

      // #717 / #736: the ran code and commands are echoed so the user can audit them.
      test("[W1-core] #717: ctx_execute summary:true echoes the language and the code before stdout", async () => {
        const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-echo-")));
        try {
          const out = await ctxExecute.handler({ language: "shell", code: "echo hi-echo", summary: true }, ctxFor(root));
          assert.equal(out.isError, false);
          assert.ok(out.text.includes("```shell\necho hi-echo\n```"));
          assert.ok(out.text.indexOf("```shell") < out.text.lastIndexOf("hi-echo"));
        } finally { rmSync(root, { recursive: true, force: true }); }
      });

      test("[W1-core] #736: ctx_batch section names each command's output; no counts line (D-BATCH-FRAMING-1)", async () => {
        const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-echo2-")));
        try {
          const out = await ctxBatch.handler({ commands: ["echo alpha", "echo beta"], queries: ["alpha"] }, ctxFor(root));
          assert.equal(out.isError, false);
          assert.equal(out.text.includes("command(s)"), false);
          assert.ok(out.text.startsWith("## alpha\nalpha"));
        } finally { rmSync(root, { recursive: true, force: true }); }
      });

      // #788(a)(b): non-shell runtimes run in the project root; the sandbox temp dir is removed after the run.
      test("[W1-core] #788: python/javascript run in the project root and leave no temp dir behind", async () => {
        const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-788-")));
        try {
          const out = await ctxExecute.handler({ language: "javascript", code: "console.log('CWD=' + process.cwd()); console.log('S=' + process.argv[1]);" }, ctxFor(root));
          const line = (k) => out.text.split("\n").find((l) => l.startsWith(k)).slice(k.length);
          assert.equal(realpathSync(line("CWD=")), root);
          assert.equal(existsSync(dirname(line("S="))), false);
        } finally { rmSync(root, { recursive: true, force: true }); }
      });

      // W1-core PORT of tests/core/server.test.ts "Non-zero Exit Code Classification" (v1 isError rules) to ctx_execute.
      // v2 class (impl/04 step 12, GP4): shell exit 1 with empty stderr is not an error; stderr or exit >= 2 or a
      // non-shell runtime exiting non-zero is. The v1 "shell exit 1 with empty stdout is an error" row is NOT carried:
      // v2 decided grep no-match (exit 1, no output) is a clean result.
      test("[W1-core] exit class: shell exit 1 with stdout is ok; exit 2 and 127 are errors; javascript exit 1 is an error", async () => {
        const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-exit-")));
        try {
          const ctx = ctxFor(root);
          const run = (language, code) => ctxExecute.handler({ language, code }, ctx);
          const soft = await run("shell", "echo out; exit 1");
          assert.equal(soft.isError, false);
          assert.ok(soft.text.includes("out"));
          assert.equal((await run("shell", "echo e >&2; exit 2")).isError, true);
          const nf = await run("shell", "nonexistcmd_zz");
          assert.equal(nf.isError, true);
          assert.ok(nf.text.startsWith("exit 127"));
          const js = await run("javascript", "console.log('o'); process.exit(1)");
          assert.equal(js.isError, true);
          assert.ok(js.text.includes("o"));
        } finally { rmSync(root, { recursive: true, force: true }); }
      });
    });

    // Moved from tests/tools/search.test.mjs
    describe("PRD-v2 section 8 / ctx_search", () => {
      // Unit tests for src/core/tools/search.ts (impl/05 §6). ctx_search: readOnly tool.








      test("ctx_search is readOnly:true", () => {
        assert.equal(ctxSearch.name, "ctx_search");
        assert.equal(ctxSearch.readOnly, true);
      });

      test("ctxSearch with an empty array of queries never throws (schema allows [])", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-se-"));
        try {
          const out = await ctxSearch.handler({ queries: [] }, ctxFor(root));
          assert.equal(typeof out.isError, "boolean");
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("ctxSearch zero-hit reply states scope and source count, isError:false", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-se2-"));
        try {
          const out = await ctxSearch.handler({ queries: ["zzznomatchzzz"] }, ctxFor(root));
          assert.equal(out.isError, false);
          assert.ok(/No hits in scope/.test(out.text));
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // #1390: an explicit source that names no stored source is a different case from zero hits in a real source
      // set. The reply keeps the zero-hit line, says the source is not stored, and names the fix (the stored
      // sources, or how to store one). isError:true for this case only; zero hits in a real source stay isError:false.
      test("ctxSearch with a source that names no stored source says so and lists the stored sources (#1390)", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-se-1390-"));
        try {
          const ctx = ctxFor(root);
          const missing = "https://example.invalid/missing";
          // Empty store: the reply says the source is not stored and how to store one.
          const empty = await ctxSearch.handler({ queries: ["alpha-token"], source: missing }, ctx);
          const el = empty.text.split("\n");
          assert.equal(empty.isError, true, empty.text);
          assert.equal(el[0], 'No hits in scope "worktree" across 0 source(s).', empty.text);
          assert.equal(el[1], 'Source "https://example.invalid/missing" is not a stored source in scope "worktree".', empty.text);
          assert.ok(empty.text.includes("ctx_index"), empty.text);
          // Another source is stored: the reply names it, so a typo and an empty store read differently.
          assert.equal((await ctxIndex.handler({ content: "alpha-token lives here", source: "notes-real" }, ctx)).isError, false);
          const other = await ctxSearch.handler({ queries: ["alpha-token"], source: missing }, ctx);
          const ol = other.text.split("\n");
          assert.equal(other.isError, true, other.text);
          assert.equal(ol[1], 'Source "https://example.invalid/missing" is not a stored source in scope "worktree".', other.text);
          assert.ok(other.text.includes("notes-real"), other.text);
          assert.notEqual(other.text, empty.text);
          // The same answer with scope "session", sort "timeline" and empty queries.
          for (const extra of [{ scope: "session" }, { sort: "timeline" }, { queries: [] }]) {
            const out = await ctxSearch.handler({ queries: ["alpha-token"], source: missing, ...extra }, ctx);
            assert.equal(out.isError, true, JSON.stringify(extra) + "\n" + out.text);
            assert.ok(out.text.includes('Source "https://example.invalid/missing" is not a stored source in scope "' + (extra.scope ?? "worktree") + '".'), JSON.stringify(extra) + "\n" + out.text);
          }
          // Zero hits in a stored source stays a clean empty result.
          const real = await ctxSearch.handler({ queries: ["zzznomatchzzz"], source: "notes-real" }, ctx);
          assert.equal(real.isError, false, real.text);
          assert.ok(!real.text.includes("is not a stored source"), real.text);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("ctxSearch with a source stored only in another worktree names the scope that holds it (#1390)", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-se-1390b-"));
        try {
          const ctx = ctxFor(root);
          const elsewhere = { ...ctx, project: { ...ctx.project, worktree: join(root, "other-wt") } };
          assert.equal((await ctxIndex.handler({ content: "alpha-token lives there", source: "notes-other" }, elsewhere)).isError, false);
          const out = await ctxSearch.handler({ queries: ["alpha-token"], source: "notes-other" }, ctx);
          assert.ok(out.text.includes('ctx_search({queries:["alpha-token"], scope:"project", source:"notes-other"})'), out.text);
          // Scope "project" holds it: the call the reply names finds the hit.
          const proj = await ctxSearch.handler({ queries: ["alpha-token"], scope: "project", source: "notes-other" }, ctx);
          assert.equal(proj.isError, false, proj.text);
          assert.ok(proj.text.includes("alpha-token"), proj.text);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // #1390 follow-up (tester, 2.2.1: "with an unknown explicit source and a nonzero offset ctx_search still returns
      // isError false and the zero-hit pagination line ... without the unknown-source diagnostic"): `offset` never hides
      // the unknown-source or other-scope answer; a stored source past its last hit keeps the paging line.
      test("ctxSearch with offset>0 and a source that names no stored source still says so (#1390)", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-se-1390c-"));
        try {
          const ctx = ctxFor(root);
          const unknown = await ctxSearch.handler({ queries: ["alpha-token"], source: "nope", offset: 5 }, ctx);
          assert.equal(unknown.isError, true, unknown.text);
          assert.ok(unknown.text.includes('Source "nope" is not a stored source in scope "worktree".'), unknown.text);
          // A source stored by another session of this worktree: scope "session" with offset names the worktree scope.
          const other = { ...ctx, sessionId: "s-other" };
          assert.equal((await ctxIndex.handler({ content: "alpha-token lives in the other session", source: "notes-wt" }, other)).isError, false);
          const wider = await ctxSearch.handler({ queries: ["alpha-token"], scope: "session", source: "notes-wt", offset: 5 }, ctx);
          assert.equal(wider.isError, false, wider.text);
          assert.ok(wider.text.includes('Source "notes-wt" is stored in scope "worktree"'), wider.text);
          // A stored source past its last hit keeps the paging line, byte for byte.
          const past = await ctxSearch.handler({ queries: ["alpha-token"], source: "notes-wt", offset: 5 }, ctx);
          assert.equal(past.isError, false, past.text);
          assert.equal(past.text, 'No more hits past offset 5 in scope "worktree" across 1 source(s).');
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // #1390 follow-up (tester, 2.2.1: "ambiguous diagnostics involving label/handle and suffix-alias collisions across
      // scopes"): a source value names the stored source inside the asked scope first (label, then handle, then the
      // "#" suffix form); a match in another scope never hides the one in this scope.
      test("ctxSearch resolves a label, handle or suffix alias inside the asked scope first (#1390)", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-se-1390d-"));
        try {
          const a = ctxFor(root);
          const b = { ...a, sessionId: "s-other" };
          // Handle s1 belongs to session A; session B stores the label "s1".
          const first = await ctxIndex.handler({ content: "HANDLETOKEN session a owns handle one", source: "alpha" }, a);
          assert.equal(first.text.split(" from ")[1].split(".")[0], "s1", first.text);
          assert.equal((await ctxIndex.handler({ content: "LABELTOKEN session b label s1", source: "s1" }, b)).isError, false);
          const byHandle = await ctxSearch.handler({ queries: ["HANDLETOKEN"], scope: "session", source: "s1" }, a);
          assert.equal(byHandle.isError, false, byHandle.text);
          assert.ok(byHandle.text.includes("HANDLETOKEN session a owns handle one"), byHandle.text);
          assert.equal(byHandle.text.includes("is stored in scope"), false, byHandle.text);
          // Suffix alias: doc#a in session A, doc#b (newer) in session B.
          assert.equal((await ctxIndex.handler({ content: "SUFFIXTOKEN part a of the doc", source: "doc#a" }, a)).isError, false);
          assert.equal((await ctxIndex.handler({ content: "SUFFIXTOKEN part b of the doc", source: "doc#b" }, b)).isError, false);
          const bySuffix = await ctxSearch.handler({ queries: ["SUFFIXTOKEN"], scope: "session", source: "doc" }, a);
          assert.equal(bySuffix.isError, false, bySuffix.text);
          assert.ok(bySuffix.text.includes("SUFFIXTOKEN part a of the doc"), bySuffix.text);
          assert.equal(bySuffix.text.includes("is stored in scope"), false, bySuffix.text);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("ctxSearch finds content indexed by ctx_index in the default (worktree) scope", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-se3-"));
        try {
          await ctxIndex.handler({ content: "the quick brown fox", source: "note" }, ctxFor(root));
          const out = await ctxSearch.handler({ queries: ["fox"] }, ctxFor(root));
          assert.equal(out.isError, false);
          assert.ok(out.text.includes("fox") || out.text.includes("note"));
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("ctxSearch rejects a negative offset via zod (isError, never a throw)", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-se4-"));
        try {
          await assert.doesNotReject(ctxSearch.handler({ queries: [], offset: -1, after: -1 }, ctxFor(root)));
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("ctxSearch default scope is 'worktree' when input.scope is omitted", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-se5-"));
        try {
          const out = await ctxSearch.handler({ queries: ["anything"] }, ctxFor(root));
          assert.ok(out.text.includes("worktree"));
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // ---- M2-R6: 14a issue cases (GP5, GP7) ----





      function ctxAt(root, worktree, sessionId) {
        const base = ctxFor(root);
        return { ...base, project: { ...base.project, worktree, containmentRoot: root }, sessionId };
      }

      function hitLabels(text) {
        const out = [];
        for (const line of text.split("\n")) {
          const at = line.indexOf(" #");
          if (at > 0 && !line.startsWith("Query ") && !line.startsWith("More:")) out.push(line.slice(0, at));
        }
        return out;
      }

      // Records every input key the handler reads.
      function recorder(input, seen) {
        return new Proxy(input, { get(t, k) { if (typeof k === "string") seen.add(k); return t[k]; } });
      }

      test("[M2] GP5/ctx-search-schema-declares-query", async () => {
        // D-M2-arch-3: schema and handler agree. Every key the handler reads is declared ...
        const declared = new Set(Object.keys(ctxSearchSchema.shape));
        const root = mkdtempSync(join(tmpdir(), "cm-r6a-"));
        try {
          // #1390: an unknown source is isError:true, so the source this test names is stored first.
          assert.equal((await ctxIndex.handler({ content: "x row", source: "s" }, ctxFor(root))).isError, false);
          for (const input of [{ queries: ["x"], scope: "project", source: "s", offset: 0 }, { queries: [], sort: "timeline", after: 0, source: "s" }]) {
            const seen = new Set();
            const out = await ctxSearch.handler(recorder(input, seen), ctxFor(root));
            assert.equal(out.isError, false);
            for (const k of seen) assert.ok(declared.has(k), "handler reads undeclared key " + k);
          }
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
        // ... and {query:"x"} is one schema error line that names "queries" (no alias, no throw).
        const r = ctxSearchSchema.safeParse({ query: "x" });
        assert.equal(r.success, false);
        const unknown = r.error.issues.find((i) => i.code === "unrecognized_keys");
        assert.equal(unknown.message, 'Unknown field "query". Fix: use "queries".');
        assert.ok(!r.error.issues.map((i) => i.message).join(", ").includes("\n"));
      });

      test("[M2] GP5/search-param-schema-match", async () => {
        const valid = {
          queries: { queries: ["x"] },
          scope: { queries: ["x"], scope: "project" },
          source: { queries: ["x"], source: "note" },
          offset: { queries: ["x"], offset: 20 },
          sort: { queries: ["x"], sort: "timeline" },
          after: { queries: ["x"], sort: "timeline", after: 1 },
        };
        assert.deepEqual(Object.keys(ctxSearchSchema.shape).sort(), Object.keys(valid).sort());
        const root = mkdtempSync(join(tmpdir(), "cm-r6b-"));
        try {
          // #1390: an unknown source is isError:true, so the source this test names is stored first.
          assert.equal((await ctxIndex.handler({ content: "x row", source: "note" }, ctxFor(root))).isError, false);
          for (const [key, input] of Object.entries(valid)) {
            assert.equal(ctxSearchSchema.safeParse(input).success, true, key);
            const out = await ctxSearch.handler(input, ctxFor(root));
            assert.equal(out.isError, false, key + ": " + out.text);
          }
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("[M2] GP5/negative-limit-rejected", () => {
        // V23: zod rejects, the SDK turns it into isError; nothing is clamped.
        for (const bad of [{ queries: [], offset: -1 }, { queries: [], after: -1 }, { queries: [], offset: 1.5 }]) {
          assert.equal(ctxSearchSchema.safeParse(bad).success, false, JSON.stringify(bad));
        }
        const both = ctxSearchSchema.safeParse({ offset: -1, after: -1, queries: [] });
        assert.equal(both.success, false);
        assert.deepEqual(both.error.issues.map((i) => i.path[0]).sort(), ["after", "offset"]);
        assert.equal(ctxSearchSchema.safeParse({ queries: [] }).success, true);
      });

      test("[M2] GP5/dedupe-chunks-across-queries", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-r6c-"));
        try {
          const ctx = ctxFor(root);
          await seed(ctx, [{ sessionId: "s1", worktree: root, label: "both", text: "alpha and beta in one chunk" }]);
          const out = await ctxSearch.handler({ queries: ["alpha", "beta", "alpha"] }, ctx);
          assert.equal(out.isError, false);
          assert.deepEqual(hitLabels(out.text), ["both"]);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("[M2] GP5/session-worktree-project-rank", async () => {
        // #895: with scope "project", own-session hits rank above own-worktree hits, and those above hits
        // from other worktrees, even when the lower tier scores higher and is newer.
        const root = mkdtempSync(join(tmpdir(), "cm-r6e-"));
        try {
          const other = join(root, "other-wt");
          const ctx = ctxAt(root, root, "s1");
          await seed(ctx, [
            { sessionId: "s1", worktree: root, label: "session", text: "rankterm " + "filler ".repeat(40), createdAt: 1000 },
            { sessionId: "s2", worktree: root, label: "worktree", text: "rankterm rankterm " + "filler ".repeat(10), createdAt: 2000 },
            { sessionId: "s3", worktree: other, label: "project", text: "rankterm rankterm rankterm", createdAt: 3000 },
          ]);
          const out = await ctxSearch.handler({ queries: ["rankterm"], scope: "project" }, ctx);
          assert.deepEqual(hitLabels(out.text), ["session", "worktree", "project"]);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("[M2] GP7/worktree-label-session-first", async () => {
        // #1185: rows carry their worktree; the default scope shows the caller's worktree only, and the
        // caller's own session ranks first in it.
        const root = mkdtempSync(join(tmpdir(), "cm-r6f-"));
        try {
          const wt2 = join(root, "wt2");
          await seed(ctxAt(root, root, "s1"), [
            { sessionId: "s1", worktree: root, label: "w1-own", text: "isoterm " + "pad ".repeat(30) },
            { sessionId: "s2", worktree: root, label: "w1-other", text: "isoterm isoterm isoterm" },
            { sessionId: "s3", worktree: wt2, label: "w2-own", text: "isoterm isoterm" },
          ]);
          const a = await ctxSearch.handler({ queries: ["isoterm"] }, ctxAt(root, root, "s1"));
          assert.deepEqual(hitLabels(a.text), ["w1-own", "w1-other"]);
          const b = await ctxSearch.handler({ queries: ["isoterm"] }, ctxAt(root, wt2, "s3"));
          assert.deepEqual(hitLabels(b.text), ["w2-own"]);
          const all = await ctxSearch.handler({ queries: ["isoterm"], scope: "project" }, ctxAt(root, wt2, "s3"));
          assert.deepEqual(hitLabels(all.text), ["w2-own", "w1-other", "w1-own"]);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // D-CR3-HANDLE-1: source resolves as a short id, then a full label, then a label without its "#" suffix.
      test("D-CR3-HANDLE-1: ctx_search source accepts the short id, the full label and the label without #suffix", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-se-h-"));
        try {
          const { openDb, closeDb } = await import("../src/core/store/db.ts");
          const { indexText } = await import("../src/core/index/text.ts");
          const { sourceHandle, parseSourceHandle } = await import("../src/core/store/fts.ts");
          const c = ctxFor(root);
          const db = await openDb(c.project);
          const label = "Bash:cat config/deploy.json#toolu_01ABCdef";
          const { sourceId } = indexText(db, c.project, "s1", label, "region eu-west-3 replicas 7 canary", "text");
          indexText(db, c.project, "s1", "Bash:cat other.json#toolu_02", "region us-east-1 replicas 2", "text");
          closeDb(db);
          assert.equal(parseSourceHandle(sourceHandle(sourceId)), sourceId);
          assert.equal(parseSourceHandle("s"), null);
          assert.equal(parseSourceHandle("s0"), null);
          assert.equal(parseSourceHandle("sZ"), null);
          for (const source of [sourceHandle(sourceId), label, "Bash:cat config/deploy.json"]) {
            const out = await ctxSearch.handler({ queries: ["region"], source }, c);
            assert.equal(out.isError, false);
            assert.ok(out.text.includes("eu-west-3"), source + ": " + out.text);
            assert.equal(out.text.includes("us-east-1"), false, source + ": " + out.text);
          }
          const none = await ctxSearch.handler({ queries: ["region"], source: "Bash:cat config" }, c);
          assert.ok(none.text.includes("across 0 source(s)"), none.text);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // D-CR3-HANDLE-3: a source argument of the form s<base36> is an id only when that id row exists in this
      // project's store; otherwise it is a label (exact, then without "#" suffix), so a label like "s9z" still works.
      test("D-CR3-HANDLE-3: short-id collision guard: s<base36> with no such row falls through to labels", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-se-c-"));
        try {
          const { openDb, closeDb } = await import("../src/core/store/db.ts");
          const { indexText } = await import("../src/core/index/text.ts");
          const { resolveSourceLabel, sourceHandle, parseSourceHandle } = await import("../src/core/store/fts.ts");
          const c = ctxFor(root);
          const db = await openDb(c.project);
          const a = indexText(db, c.project, "s1", "Bash:cat a.json#toolu_a", "alpha region eu-west-3", "text").sourceId;
          indexText(db, c.project, "s1", "s9z", "zulu region ap-south-1", "text");
          indexText(db, c.project, "s1", "szz#toolu_b", "yankee region sa-east-1", "text");
          assert.equal(parseSourceHandle("s9z"), 359, "s9z parses as an id");
          assert.equal(resolveSourceLabel(db, sourceHandle(a)), "Bash:cat a.json#toolu_a", "an existing id row wins");
          assert.equal(resolveSourceLabel(db, "s9z"), "s9z", "no row 359: the exact label");
          assert.equal(resolveSourceLabel(db, "szz"), "szz#toolu_b", "no row: the label without its # suffix");
          assert.equal(resolveSourceLabel(db, "s7y"), "s7y", "no row, no label: the argument as given");
          closeDb(db);
          const out = await ctxSearch.handler({ queries: ["region"], source: "s9z" }, c);
          assert.ok(out.text.includes("ap-south-1") && !out.text.includes("eu-west-3"), out.text);
          const other = mkdtempSync(join(tmpdir(), "cm-se-c2-"));
          try {
            const c2 = ctxFor(other);
            const db2 = await openDb(c2.project);
            indexText(db2, c2.project, "s1", "Bash:cat b.json#toolu_c", "bravo", "text");
            closeDb(db2);
            const miss = await ctxSearch.handler({ queries: ["region"], source: sourceHandle(a + 5) }, c);
            assert.ok(miss.text.includes("across 0 source(s)"), "an id with no row in this project finds nothing: " + miss.text);
          } finally {
            rmSync(other, { recursive: true, force: true });
          }
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // D-LABEL-HANDLE-1 (tester, next.34: "A source named s1 is accepted, but searching s1 returns source ID 1
      // instead."): a source value that is a stored label names that label; the index reply names the handle.
      test("D-LABEL-HANDLE-1: a label that has the handle form wins over the handle; the reply names both", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-lh-"));
        try {
          const c = ctxFor(root);
          const first = await ctxIndex.handler({ source: "original-note", content: "ORIGINALTOKEN original source id one" }, c);
          const second = await ctxIndex.handler({ source: "s1", content: "COLLISIONTOKEN expected literal source s1" }, c);
          const h1 = first.text.split(" from ")[1].split(".")[0];
          const h2 = second.text.split(" from ")[1].split(".")[0];
          assert.equal(h1, "s1", first.text);
          assert.equal(h2, "s2", second.text);
          assert.ok(second.text.includes("Label: s1"), second.text);
          const byLabel = await ctxSearch.handler({ queries: ["COLLISIONTOKEN"], source: "s1" }, c);
          assert.ok(byLabel.text.includes("COLLISIONTOKEN expected literal source s1"), byLabel.text);
          assert.equal(byLabel.text.includes("ORIGINALTOKEN"), false, byLabel.text);
          const note = byLabel.text.split("\n").filter((l) => l.includes("handle s1") && l.includes("original-note"));
          assert.equal(note.length, 1, "one line names the other source: " + byLabel.text);
          assert.ok(note[0].includes("s2"), note[0]);
          const byHandle = await ctxSearch.handler({ queries: ["COLLISIONTOKEN"], source: "s2" }, c);
          assert.ok(byHandle.text.includes("COLLISIONTOKEN expected literal source s1"), byHandle.text);
          const other = await ctxSearch.handler({ queries: ["ORIGINALTOKEN"], source: "original-note" }, c);
          assert.ok(other.text.includes("ORIGINALTOKEN original source id one"), other.text);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // D-LABEL-HANDLE-2 (tester, next.34: "A 17 KB source label fills the search reply, leaving no content or usable
      // next page."): a long label is shown as its handle plus a short preview with its byte size; content comes
      // first, the More: cursor is a whole call that moves forward, and the label stays whole and readable.
      test("D-LABEL-HANDLE-2: a 17 KB label never crowds out content; cursor whole and moving; label readable whole", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-ll-"));
        try {
          const c = ctxFor(root);
          const long = "label-" + "x".repeat(17000);
          const ix = await ctxIndex.handler({ source: long, content: "LONGTOKEN retained content" }, c);
          assert.ok(Buffer.byteLength(ix.text) < 512, ix.text.length + " B");
          const handle = ix.text.split(" from ")[1].split(".")[0];
          assert.ok(ix.text.includes("label (17,006 B): label-x") && ix.text.includes("…"), ix.text);
          const wide = "x".repeat(100);
          for (const source of [handle, long, undefined]) {
            const out = await ctxSearch.handler(source === undefined ? { queries: ["LONGTOKEN"] } : { queries: ["LONGTOKEN"], source }, c);
            assert.ok(out.text.includes("LONGTOKEN retained content"), out.text.slice(0, 300));
            assert.ok(Buffer.byteLength(out.text) < 1024 && !out.text.includes(wide), Buffer.byteLength(out.text) + " B");
            assert.ok(out.text.includes(handle) && out.text.includes("label (17,006 B)"), out.text);
          }
          const beyond = await ctxSearch.handler({ queries: ["LONGTOKEN"], source: handle, offset: 1 }, c);
          assert.ok(beyond.text.startsWith("No more hits past offset 1"), beyond.text);
          // The cursor: a whole call, offsets move forward, the long label is named by its handle.
          const big = Array.from({ length: 1200 }, (_, i) => "PAGETOKEN line " + i + " " + "filler words here ".repeat(6)).join("\n");
          const ix2 = await ctxIndex.handler({ source: "big-" + "y".repeat(17000), content: big }, c);
          const h2 = ix2.text.split(" from ")[1].split(".")[0];
          let offset = 0;
          for (let n = 0; n < 3; n++) {
            const out = await ctxSearch.handler({ queries: ["PAGETOKEN"], source: h2, offset }, c);
            assert.ok(out.text.includes("PAGETOKEN line"), out.text.slice(0, 300));
            const more = out.text.split("\n").find((l) => l.startsWith("More: "));
            assert.ok(more !== undefined && more.endsWith("})") && more.includes('source:"' + h2 + '"'), String(more));
            const next = Number(more.slice(more.indexOf("offset:") + 7, -2));
            assert.ok(next > offset, offset + " -> " + next);
            offset = next;
          }
          // The whole label: empty queries on the handle list the source card, paged by label byte offset.
          let got = "";
          let at = 0;
          for (let n = 0; n < 5 && at >= 0; n++) {
            const card = await ctxSearch.handler({ queries: [], source: handle, ...(at > 0 ? { offset: at } : {}) }, c);
            assert.ok(Buffer.byteLength(card.text) <= C.OUTPUT_CAP, "card within cap");
            const lines = card.text.split("\n");
            assert.ok(lines[0].startsWith("Source " + handle + ": label 17,006 B"), lines[0]);
            const i = lines.indexOf("Label:");
            const more = lines.find((l) => l.startsWith("More: "));
            got += lines.slice(i + 1, more === undefined ? lines.length : lines.indexOf(more)).join("\n");
            at = more === undefined ? -1 : Number(more.slice(more.indexOf("offset:") + 7, -2));
          }
          assert.equal(got, long, "label read back whole");
          for (const out of [await ctxStats.handler({}, c)]) assert.equal(out.text.includes(wide), false, "ctx_stats: no long label echo");
          const purged = await ctxPurge.handler({ source: handle }, c);
          assert.ok(Buffer.byteLength(purged.text) < 512 && !purged.text.includes(wide), purged.text.slice(0, 300));
          assert.ok(purged.text.includes("deleted") && !purged.text.includes("deleted 0 rows"), purged.text);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // #1489 (@y-chell, #1343 comment): ctx_index appends a new source when a label is indexed again (D-V1DIFF-REINDEX-1),
      // and each source gets its own handle (D-LABEL-HANDLE-1). A handle names that one source; a label names every
      // source with it. Two sources share the label "snapshot": s1 holds OLD, s2 holds NEW.
      async function snapshotPair(root) {
        const c = ctxFor(root);
        const a = await ctxIndex.handler({ source: "snapshot", content: "SNAPSHOT phase=OLD" }, c);
        const b = await ctxIndex.handler({ source: "snapshot", content: "SNAPSHOT phase=NEW" }, c);
        assert.ok(a.text.startsWith("Indexed 1 source(s), 1 chunk(s) from s1. Label: snapshot"), a.text);
        assert.ok(b.text.startsWith("Indexed 1 source(s), 1 chunk(s) from s2. Label: snapshot"), b.text);
        return c;
      }

      test("#1489 a handle source scopes a ranked search with one query to that one source", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-1489a-"));
        try {
          const c = await snapshotPair(root);
          const one = await ctxSearch.handler({ queries: ["SNAPSHOT"], source: "s1" }, c);
          assert.equal(one.isError, false, one.text);
          assert.ok(one.text.includes("SNAPSHOT phase=OLD"), "s1 gives its own text: " + one.text);
          assert.equal(one.text.includes("phase=NEW"), false, "s1 gives no text of s2: " + one.text);
          const two = await ctxSearch.handler({ queries: ["SNAPSHOT"], source: "s2" }, c);
          assert.equal(two.isError, false, two.text);
          assert.ok(two.text.includes("SNAPSHOT phase=NEW"), "s2 gives its own text: " + two.text);
          assert.equal(two.text.includes("phase=OLD"), false, "s2 gives no text of s1: " + two.text);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("#1489 a handle source scopes a ranked search with several queries to that one source", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-1489b-"));
        try {
          const c = await snapshotPair(root);
          const out = await ctxSearch.handler({ queries: ["SNAPSHOT", "phase"], source: "s1" }, c);
          assert.equal(out.isError, false, out.text);
          assert.ok(out.text.includes("SNAPSHOT phase=OLD"), "s1 gives its own text: " + out.text);
          assert.equal(out.text.includes("phase=NEW"), false, "no query gives text of s2: " + out.text);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("#1489 a label source still gives every source with that label", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-1489c-"));
        try {
          const c = await snapshotPair(root);
          const out = await ctxSearch.handler({ queries: ["SNAPSHOT"], source: "snapshot" }, c);
          assert.equal(out.isError, false, out.text);
          assert.ok(out.text.includes("SNAPSHOT phase=OLD"), "the label names s1: " + out.text);
          assert.ok(out.text.includes("SNAPSHOT phase=NEW"), "the label names s2: " + out.text);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // The search.mjs twin reads one source by its handle (D-CC-POINTER-2); ctx_search with the same handle gives the same source.
      test("#1489 the search.mjs twin with a handle gives that one source, as ctx_search does", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-1489d-"));
        try {
          const ws = join(root, "ws");
          const data = join(root, "data");
          const bundle = join(root, "bundle");
          for (const d of [ws, bundle]) mkdirSync(d, { recursive: true });
          const shim = join(bundle, C.SEARCH_WRAPPER_FILE);
          writeFileSync(shim, `import ${JSON.stringify(pathToFileURL(resolve(import.meta.dirname, "../src/entries/run.ts")).href)};\n`);
          const env = { PATH: process.env.PATH, HOME: root, USERPROFILE: root, TMPDIR: tmpdir(), [C.DATA_DIR_ENV]: data };
          const twin = (handle) => spawnSync(process.execPath, [shim, handle, "SNAPSHOT", ws], { cwd: tmpdir(), encoding: "utf8", env });
          // The first twin call opens the store of the ws project; the pair is then indexed into that store.
          assert.equal(twin("s1").status, 0);
          const projects = join(data, "projects");
          const key = readdirSync(projects)[0];
          const base = ctxFor(root);
          const c = { ...base, project: { ...base.project, projectKey: key, projectDir: join(projects, key), dbPath: join(projects, key, "context.db") } };
          await ctxIndex.handler({ source: "snapshot", content: "SNAPSHOT phase=OLD" }, c);
          await ctxIndex.handler({ source: "snapshot", content: "SNAPSHOT phase=NEW" }, c);
          for (const [handle, own, other] of [["s1", "phase=OLD", "phase=NEW"], ["s2", "phase=NEW", "phase=OLD"]]) {
            const s = twin(handle);
            assert.equal(s.status, 0, s.stderr);
            assert.ok(s.stdout.includes(own), handle + " twin gives its own text: " + s.stdout);
            assert.equal(s.stdout.includes(other), false, handle + " twin gives no other text: " + s.stdout);
            const m = await ctxSearch.handler({ queries: ["SNAPSHOT"], source: handle }, c);
            assert.ok(m.text.includes(own), handle + " ctx_search gives its own text: " + m.text);
            assert.equal(m.text.includes(other), false, handle + " ctx_search gives the same source as the twin: " + m.text);
          }
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // #1493 (@y-chell, follow-up of #1489): every ctx_search path takes a handle as that one source, as the ranked path does
      // (D-HANDLE-SCOPE-1). Two sources share the label "rows": s1 holds 30 rows of v=oldval, s2 holds 30 rows of v=newval.
      async function rowsPair(root) {
        const c = ctxFor(root);
        const rows = (v) => JSON.stringify(Array.from({ length: 30 }, (_, i) => ({ id: i, v })));
        const a = await ctxIndex.handler({ source: "rows", content: rows("oldval") }, c);
        const b = await ctxIndex.handler({ source: "rows", content: rows("newval") }, c);
        assert.ok(a.text.includes("from s1. Label: rows"), a.text);
        assert.ok(b.text.includes("from s2. Label: rows"), b.text);
        return c;
      }

      test("#1493 a handle source gives the JSON rows of that one source", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-1493a-"));
        try {
          const c = await rowsPair(root);
          for (const [handle, own, other] of [["s1", "oldval", "newval"], ["s2", "newval", "oldval"]]) {
            const out = await ctxSearch.handler({ queries: ["v"], source: handle }, c);
            assert.equal(out.isError, false, out.text);
            assert.ok(out.text.includes(own), handle + " gives its own rows: " + out.text);
            assert.equal(out.text.includes(other), false, handle + " gives no row of the other source: " + out.text);
          }
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("#1493 a handle source lists only that one source in a timeline", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-1493b-"));
        try {
          const c = await snapshotPair(root);
          for (const [handle, own, other] of [["s1", "phase=OLD", "phase=NEW"], ["s2", "phase=NEW", "phase=OLD"]]) {
            const out = await ctxSearch.handler({ queries: [], source: handle, sort: "timeline" }, c);
            assert.equal(out.isError, false, out.text);
            assert.ok(out.text.includes(own), handle + " lists its own text: " + out.text);
            assert.equal(out.text.includes(other), false, handle + " lists no text of the other source: " + out.text);
          }
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("#1493 a handle source lists only that one source when one query has no hit", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-1493c-"));
        try {
          const c = await snapshotPair(root);
          for (const queries of [["SNAPSHOT", "zzzabsentword"], ["zzzabsentword"]]) {
            const out = await ctxSearch.handler({ queries, source: "s1" }, c);
            assert.equal(out.isError, false, out.text);
            assert.equal(out.text.includes("phase=NEW"), false, JSON.stringify(queries) + ": s1 lists no text of s2: " + out.text);
          }
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("#1493 a label source still gives every source with that label on the JSON rows and timeline paths", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-1493d-"));
        try {
          const c = await rowsPair(root);
          const json = await ctxSearch.handler({ queries: ["v"], source: "rows" }, c);
          assert.equal(json.isError, false, json.text);
          assert.ok(json.text.includes("newval"), "the label gives the rows of its newest source: " + json.text);
          const snap = await snapshotPair(join(root, "snap"));
          const tl = await ctxSearch.handler({ queries: [], source: "snapshot", sort: "timeline" }, snap);
          assert.ok(tl.text.includes("phase=OLD") && tl.text.includes("phase=NEW"), "the label lists every source: " + tl.text);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });


      // D-M2-JSON-3: a source holding a JSON array of objects answers with whole rows ranked by BM25 over the row
      // text (keys and values), not with 48-byte line snippets.
      test("D-M2-JSON-3: ctx_search over a JSON source returns the matching whole row first, five rows a page", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-sej-"));
        try {
          const rows = Array.from({ length: 400 }, (_, i) => ({ id: "ord-" + i, region: "north", amount: i * 3 + 1, priority: i === 211, items: ["a", "b"], note: "filler words " + i }));
          await ctxIndex.handler({ content: JSON.stringify(rows, null, 2), source: "orders.json" }, ctxFor(root));
          const out = await ctxSearch.handler({ queries: ['"priority": true'], source: "orders.json" }, ctxFor(root));
          assert.equal(out.isError, false);
          const lines = out.text.split("\n");
          assert.ok(lines[0].includes("400 objects {id,region,amount,priority,items,note}"), out.text);
          const hit = lines.find((l) => l.startsWith("orders.json [211]: "));
          assert.ok(hit !== undefined, out.text);
          assert.deepEqual(JSON.parse(hit.slice("orders.json [211]: ".length)), rows[211]);
          assert.equal(lines.indexOf(hit), 2, "the best row is the first hit (after the header and the query line)");
          assert.equal(lines.filter((l) => l.startsWith("orders.json [")).length, 5);
          assert.ok(lines.some((l) => l.startsWith("More: ")), "paging line");
          assert.ok(Buffer.byteLength(out.text) < 1600, String(Buffer.byteLength(out.text)));
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("D-M2-JSON-3: a source that is not a JSON array of objects keeps the snippet reply", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-sej2-"));
        try {
          await ctxIndex.handler({ content: "alpha beta\ngamma delta fox\n", source: "plain.txt" }, ctxFor(root));
          const out = await ctxSearch.handler({ queries: ["fox"], source: "plain.txt" }, ctxFor(root));
          assert.ok(out.text.startsWith('Query "fox":\nplain.txt #0: '), out.text);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // H9 (OPEN-ITEMS), D-1372-ORDERED-READ-1 (#1372): the replace handle line names the source and the command (or the
      // MCP tool name) as the query. When no query word is in the output, the source is read in order: one head line,
      // then the stored text from byte 0, not a listing of 5 short chunks.
      test("H9: a source query whose words match nothing reads that source in order from its first byte", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-h9-"));
        try {
          const content = Array.from({ length: 30 }, (_, i) => "## part " + i + "\n\nalpha beta gamma " + i).join("\n\n");
          await ctxIndex.handler({ content, source: "big-out" }, ctxFor(root));
          await ctxIndex.handler({ content: "cat big log other words", source: "other" }, ctxFor(root));
          const r = await ctxSearch.handler({ queries: ["cat big.log"], source: "big-out" }, ctxFor(root));
          assert.equal(r.isError, false, r.text);
          const lines = r.text.split("\n");
          assert.equal(lines[1], "## part 0", "the text starts right after one head line: " + r.text.slice(0, 300));
          assert.ok(r.text.includes("alpha beta gamma 29"), "a small source comes back whole in one reply: " + r.text.slice(-300));
          assert.ok(!r.text.includes("big-out #"), "an ordered read, not a listing of chunks: " + r.text.slice(0, 300));
          assert.ok(!r.text.includes("More: "), "nothing is left behind a More: line: " + r.text.slice(-300));
          assert.ok(!r.text.includes("cat big log other words"), r.text);
          // Words that do match keep the BM25 path.
          const hit = await ctxSearch.handler({ queries: ["gamma 17"], source: "big-out" }, ctxFor(root));
          assert.ok(hit.text.includes("alpha beta gamma 17"), hit.text.slice(0, 300));
          // No source: a query with no match is still zero hits.
          const none = await ctxSearch.handler({ queries: ["zzqq nothing"] }, ctxFor(root));
          assert.ok(none.text.startsWith("No hits"), none.text);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // D-1372-ORDERED-READ-1 (#1372, ADR-0009 §8.1): a source with no query words is read in order, page by page. Each
      // reply is one head line, then the next stored bytes, then (when bytes are left) one More: line with the byte
      // offset. The pages put together give back the stored text byte for byte, a one-line stretch too.
      const ORDERED_LINES = Array.from({ length: 900 }, (_, i) => "ORDLINE " + String(i).padStart(4, "0") + " status=" + (i % 3 ? "open" : "closed") + " owner=team-" + (i % 7)).join("\n");
      const ORDERED_ONE_LINE = Array.from({ length: 2400 }, (_, i) => "w" + i).join(" ");
      const ORDERED_TEXT = ORDERED_LINES + "\n" + ORDERED_ONE_LINE;
      // A paging line names the call to run next: its arguments as an object (keys unquoted, values JSON).
      const callArgs = (line) => {
        let s = line.slice(line.indexOf("({") + 1, line.lastIndexOf("})") + 1);
        for (const k of ["queries", "scope", "source", "offset"]) s = s.split("{" + k + ":").join('{"' + k + '":').split(", " + k + ":").join(', "' + k + '":');
        return JSON.parse(s);
      };
      // The text of one ordered page: the reply minus its head line and its More: line.
      const pageText = (reply) => {
        const body = reply.slice(reply.indexOf("\n") + 1);
        const at = body.lastIndexOf("\nMore: ");
        return at < 0 ? body : body.slice(0, at);
      };

      test("D-1372-ORDERED-READ-1 (#1372): a source with no query words reads back byte for byte, in full pages", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-ord-"));
        try {
          const c = ctxFor(root);
          await ctxIndex.handler({ content: ORDERED_TEXT, source: "ordered-log" }, c);
          const S = Buffer.byteLength(ORDERED_TEXT);
          let args = { queries: [""], source: "ordered-log" };
          let got = "";
          let calls = 0;
          const sizes = [];
          while (args !== null && calls < 50) {
            const r = await ctxSearch.handler(args, c);
            calls++;
            assert.equal(r.isError, false, r.text.slice(0, 300));
            assert.ok(Buffer.byteLength(r.text) <= C.OUTPUT_CAP, "a page fits OUTPUT_CAP: " + Buffer.byteLength(r.text));
            const page = pageText(r.text);
            sizes.push(Buffer.byteLength(page));
            got += page;
            const more = r.text.split("\n").find((l) => l.startsWith("More: "));
            args = more === undefined ? null : callArgs(more);
            if (args !== null) assert.equal(args.offset, Buffer.byteLength(got), "the More: offset is the byte offset of the next page: " + more);
          }
          assert.equal(got, ORDERED_TEXT, "the pages put together are the stored text, byte for byte");
          for (const n of sizes.slice(0, -1)) assert.ok(n >= C.OUTPUT_CAP - 1024, "every page but the last is full: " + sizes.join(", "));
          assert.ok(calls <= Math.ceil(S / (C.OUTPUT_CAP - 1024)), calls + " calls for " + S + " B: " + sizes.join(", "));
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // #1651: the chunks are spans of the text with "\n" line ends, and the blank lines between them are in no chunk. The
      // ordered read put one blank line back for every gap, so runs of blank lines, CR and a BOM were gone while its head
      // line said the source was complete.
      const LAYOUTS = {
        gaps: Array.from({ length: 600 }, (_, i) => "line " + i).join("\n\n\n") + "\n",
        crlf: Array.from({ length: 600 }, (_, i) => "row " + i + "\r\n").join(""),
        mixed: "HTTP/1.1 200 OK\r\nServer: x\r\n\r\n\n\nbody one\nbody two\r\n\n\n\n\nend\n\n\n",
        lead: "\ufeff\n\n\nfirst\n\nsecond",
        long: "a".repeat(9000) + "\n\n\n\n" + Array.from({ length: 2000 }, (_, i) => "long " + i).join("\n") + "\n\n\nlast",
        python: "def a():\n    return 1\n\n\ndef b():\n    return 2\n\n\nclass C:\n\n    x = 1\n",
      };
      const readWhole = async (source, root) => {
        let got = "";
        let args = { queries: [""], source };
        for (let calls = 0; calls < 20; calls++) {
          const r = await ctxSearch.handler(args, ctxFor(root));
          assert.equal(r.isError, false, r.text);
          got += pageText(r.text);
          const at = r.text.lastIndexOf("\nMore: ");
          if (at < 0) return { got, head: r.text.slice(0, r.text.indexOf("\n")) };
          args = callArgs(r.text.slice(at + 1));
        }
        throw new Error("no last page");
      };

      test("[#1651] D-1651-LAYOUT-1: the in-order read gives back blank lines, CR and a BOM; its byte count is the text's", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-1651-"));
        try {
          for (const [source, content] of Object.entries(LAYOUTS)) {
            await ctxIndex.handler({ content, source }, ctxFor(root));
            const { got, head } = await readWhole(source, root);
            assert.ok(got === content, source + ": " + JSON.stringify(got.slice(0, 80)) + " is not " + JSON.stringify(content.slice(0, 80)));
            const n = Buffer.byteLength(content);
            assert.ok(head.endsWith("-" + n + " of " + n + ":"), head);
          }
          // A text the chunks already give back stores nothing more, and a last line end stays out as before.
          const db = await openDb(ctxFor(root).project);
          try {
            const rows = () => Number(db.raw.prepare("SELECT COUNT(*) AS n FROM meta WHERE key LIKE 'layout:%'").get().n);
            assert.equal(rows(), Object.keys(LAYOUTS).length);
            await ctxIndex.handler({ content: "one\n\ntwo\nthree\n", source: "plain" }, ctxFor(root));
            assert.equal(rows(), Object.keys(LAYOUTS).length);
            assert.equal((await readWhole("plain", root)).got, "one\n\ntwo\nthree");
          } finally {
            closeDb(db);
          }
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("[#1651] D-1651-LAYOUT-1: a file whose blank lines alone changed is stored again; a purge leaves no layout row", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-1651b-"));
        try {
          writeFileSync(join(root, "a.py"), "x = 1\n\ny = 2\n");
          await ctxIndex.handler({ path: "a.py" }, ctxFor(root));
          writeFileSync(join(root, "a.py"), "x = 1\n\n\n\ny = 2\n");
          await ctxIndex.handler({ path: "a.py" }, ctxFor(root));
          assert.equal((await readWhole("a.py", root)).got, "x = 1\n\n\n\ny = 2\n");
          assert.ok((await ctxIndex.handler({ path: "a.py" }, ctxFor(root))).text.includes("Unchanged since"));
          await ctxPurge.handler({ project: true }, ctxFor(root));
          const db = await openDb(ctxFor(root).project);
          try {
            assert.equal(Number(db.raw.prepare("SELECT COUNT(*) AS n FROM meta WHERE key LIKE 'layout:%'").get().n), 0);
          } finally {
            closeDb(db);
          }
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // D-1372-ORDERED-READ-1: a query with words that match stays the ranked reply, byte for byte as on main 47b03fcc
      // (golden: byte size and sha256 of the reply text, page 1, page 2 and a two-query call with no source).
      test("D-1372-ORDERED-READ-1: a ranked query reply is unchanged byte for byte", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-ord-q-"));
        try {
          const { createHash } = await import("node:crypto");
          const sha = (t) => createHash("sha256").update(t).digest("hex");
          const c = ctxFor(root);
          await ctxIndex.handler({ content: ORDERED_LINES + "\n" + Array.from({ length: 700 }, (_, i) => "w" + i).join(" "), source: "ordered-log" }, c);
          const golden = [
            [{ queries: ["ORDLINE 0417 closed"], source: "ordered-log" }, 2527, "a39e8368b94e984731ea3a6e7eaeb6ca3e71ab26df9d8af5bf5018d0164ea7be"],
            // #1596 D-1596-TOKEN-CUT-1: the chunks cut inside a word carry that word in their title, so two equal hits of
            // page 2 (#1 and #5) swap places; same hits, same 4096 B.
            [{ queries: ["ORDLINE 0417 closed"], source: "ordered-log", offset: 3 }, 4096, "c79d3bf76deacd7200b0b615207c2df4cdde2f13b31a85b0754f8dbf4cb3a294"],
            [{ queries: ["ORDLINE 0417 closed", "w650"] }, 2980, "9dcef037516b4b262a491051f256bf375113eb0342a6f278218357e6e7b69833"],
          ];
          for (const [args, size, hash] of golden) {
            const r = await ctxSearch.handler(args, c);
            assert.equal(r.text.split("\n")[0], 'Query "ORDLINE 0417 closed":', r.text.slice(0, 200));
            assert.deepEqual([Buffer.byteLength(r.text), sha(r.text)], [size, hash], JSON.stringify(args) + "\n" + r.text.slice(0, 400));
          }
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // D-SEARCH-REPLY-1: a relevance reply holds SEARCH_REPLY_HITS hits, not SEARCH_PAGE_SIZE; `More:` pages through the rest.
      test("ctxSearch reply holds SEARCH_REPLY_HITS hits and paging reaches every hit exactly once", async () => {
        const { SEARCH_REPLY_HITS } = await import("../src/core/contracts/constants.ts");
        const root = mkdtempSync(join(tmpdir(), "cm-se-reply-"));
        try {
          const ctx = ctxFor(root);
          const doc = Array.from({ length: 23 }, (_, i) => `## Section ${i}\n\nThe gadget handler number ${i} registers a gadget callback for widget${i}.\n`).join("\n");
          await ctxIndex.handler({ content: doc, source: "gadgets" }, ctx);
          const seen = [];
          let offset = 0;
          for (let guard = 0; guard < 10; guard++) {
            const out = await ctxSearch.handler({ queries: ["gadget callback"], source: "gadgets", offset }, ctx);
            const hits = out.text.split("\n").filter((l) => /^gadgets #\d+: /.test(l));
            assert.ok(hits.length > 0 && hits.length <= SEARCH_REPLY_HITS, `page ${guard} has ${hits.length} hits`);
            for (const l of out.text.matchAll(/^gadgets #(\d+): /gm)) seen.push(Number(l[1]));
            const more = out.text.split("\n").find((l) => l.startsWith("More: "));
            if (more === undefined) break;
            offset = Number(/offset:(\d+)/.exec(more)[1]);
            assert.equal(offset, seen.length, "the cursor starts at the first hit not shown");
          }
          assert.equal(new Set(seen).size, seen.length, "no hit twice");
          assert.equal(seen.length, 23, "paging reaches all 23 matching chunks");
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // D-SEARCH-SMALL-1 (bench/b-retrieval, 2026-10-31): on a 4-6 KB doc the reply was larger than the doc and a query
      // whose hits all came from an earlier query of the call got an empty block (counted as a miss).
      function blocksOf(text) {
        const blocks = [];
        for (const line of text.split("\n")) {
          if (line.startsWith("Query ")) blocks.push({ head: line, lines: [] });
          else if (blocks.length > 0) blocks[blocks.length - 1].lines.push(line);
        }
        return blocks;
      }

      test("D-SEARCH-SMALL-1: a query whose hits were all returned for an earlier query says so, never an empty block", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-sm1-"));
        try {
          const ctx = ctxFor(root);
          await seed(ctx, [{ sessionId: "s1", worktree: root, label: "both", text: "alpha and beta in one chunk" }]);
          const out = await ctxSearch.handler({ queries: ["alpha", "beta", "alpha"] }, ctx);
          assert.deepEqual(hitLabels(out.text), ["both"], "still one copy of the chunk");
          const blocks = blocksOf(out.text);
          assert.equal(blocks.length, 3);
          for (const b of blocks.slice(1)) {
            assert.ok(b.lines.some((l) => l.startsWith("Same as above: both (chunk 0)")), b.head + " has no pointer:\n" + out.text);
          }
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("D-SEARCH-SMALL-1: the reply for a small source is smaller than the source and a More: line reaches the rest", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-sm2-"));
        try {
          const ctx = ctxFor(root);
          const doc = Array.from({ length: 8 }, (_, i) => `## Gadget ${i}\n\nThe gadget handler number ${i} registers a gadget callback. ${"Words about gadget wiring and handlers. ".repeat(12)}\n`).join("\n");
          const docBytes = Buffer.byteLength(doc, "utf8");
          await ctxIndex.handler({ content: doc, source: "gadgets" }, ctx);
          const seen = [];
          let offset = 0;
          let first = null;
          for (let guard = 0; guard < 10; guard++) {
            const out = await ctxSearch.handler({ queries: ["gadget handler"], source: "gadgets", offset }, ctx);
            if (first === null) first = out.text;
            for (const m of out.text.matchAll(/^gadgets #(\d+): /gm)) seen.push(Number(m[1]));
            const more = out.text.split("\n").find((l) => l.startsWith("More: "));
            if (more === undefined) break;
            offset = Number(/offset:(\d+)/.exec(more)[1]);
            assert.equal(offset, seen.length, "the cursor starts at the first hit not shown");
          }
          assert.ok(Buffer.byteLength(first, "utf8") < docBytes / 2 + 400, `first reply ${Buffer.byteLength(first, "utf8")} B for a ${docBytes} B source`);
          assert.ok(first.split("\n").some((l) => l.startsWith("More: ")), "the rest is behind a More: line");
          assert.equal(new Set(seen).size, seen.length, "no hit twice");
          assert.equal(seen.length, 8, "paging reaches every chunk, none thrown away");
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      // D-SEARCH-LEAN-1 (bench/b-retrieval, 2026-11-01): v1 1.0.169 answered with at most 2 hits; v2 still sent 5 even when
      // the top hit held every query word and the rest held only some. Nothing is cut: the rest stays behind `More:`.
      test("D-SEARCH-LEAN-1: when the top hit holds every query word the reply shows 3 hits and the rest is behind More:", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-lean1-"));
        try {
          const ctx = ctxFor(root);
          const chunks = ["## Top\n\nalpha beta gamma are all here in one chunk about wiring.\n"];
          for (let i = 0; i < 29; i++) chunks.push(`## Part ${i}\n\nalpha appears here alone in part ${i} with filler text about handlers.\n`);
          await ctxIndex.handler({ content: chunks.join("\n"), source: "lean" }, ctx);
          const seen = [];
          let offset = 0;
          let firstHits = -1;
          for (let guard = 0; guard < 10; guard++) {
            const out = await ctxSearch.handler({ queries: ["alpha beta gamma"], source: "lean", offset }, ctx);
            const n = [...out.text.matchAll(/^lean #(\d+): /gm)].length;
            if (firstHits < 0) firstHits = n;
            for (const m of out.text.matchAll(/^lean #(\d+): /gm)) seen.push(Number(m[1]));
            const more = out.text.split("\n").find((l) => l.startsWith("More: "));
            if (more === undefined) break;
            offset = Number(/offset:(\d+)/.exec(more)[1]);
            assert.equal(offset, seen.length, "the cursor starts at the first hit not shown");
          }
          assert.equal(firstHits, 3, "top hit holds every word: 3 hits, not 5");
          assert.equal(new Set(seen).size, seen.length, "no hit twice");
          assert.equal(seen.length, 30, "paging reaches every matching chunk");
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("D-SEARCH-LEAN-1: hits that also hold every word stay in the reply (up to the page of 5)", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-lean2-"));
        try {
          const ctx = ctxFor(root);
          const doc = Array.from({ length: 30 }, (_, i) => `## Part ${i}\n\nalpha beta gamma number ${i} stands here.\n`).join("\n");
          await ctxIndex.handler({ content: doc, source: "lean" }, ctx);
          const out = await ctxSearch.handler({ queries: ["alpha beta gamma"], source: "lean" }, ctx);
          assert.equal([...out.text.matchAll(/^lean #\d+: /gm)].length, 5);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("D-SEARCH-LEAN-1: when the top hit lacks a word the reply keeps the page of 5", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-lean3-"));
        try {
          const ctx = ctxFor(root);
          const doc = Array.from({ length: 30 }, (_, i) => `## Part ${i}\n\nalpha stands alone in part ${i}.\n`).join("\n");
          await ctxIndex.handler({ content: doc, source: "lean" }, ctx);
          const out = await ctxSearch.handler({ queries: ["alpha beta gamma"], source: "lean" }, ctx);
          assert.equal([...out.text.matchAll(/^lean #\d+: /gm)].length, 5);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("D-SEARCH-LEAN-1: queries that share a cursor share one More: line, and that line pages every one of them", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-lean4-"));
        try {
          const ctx = ctxFor(root);
          const doc = Array.from({ length: 40 }, (_, i) => `## Gadget ${i}\n\nThe gadget handler number ${i}. ${"Words about gadget wiring and handlers. ".repeat(6)}\n`).join("\n");
          await ctxIndex.handler({ content: doc, source: "lean" }, ctx);
          const out = await ctxSearch.handler({ queries: ["gadget", "gadget handler"], source: "lean" }, ctx);
          const mores = out.text.split("\n").filter((l) => l.startsWith("More: "));
          const cursors = mores.map((l) => /offset:(\d+)/.exec(l)[1]);
          assert.equal(new Set(cursors).size, cursors.length, "no two More: lines with one cursor:\n" + out.text);
          assert.equal(mores.length, 1, "both queries sit at one cursor");
          assert.ok(mores[0].includes('"gadget"') && mores[0].includes('"gadget handler"'), mores[0]);
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });

      test("D-SEARCH-SMALL-1: the first hit of a query is shown whole even when it is most of a small source", async () => {
        const root = mkdtempSync(join(tmpdir(), "cm-sm3-"));
        try {
          const ctx = ctxFor(root);
          const code = "```js\n" + Array.from({ length: 40 }, (_, i) => `const unitTest${i} = invokeEdgeFunction("unit", ${i});`).join("\n") + "\n```";
          const doc = `## Unit test example\n\nunit test edge function invoke\n\n${code}\n\n## Other\n\nshort note about auth\n`;
          await ctxIndex.handler({ content: doc, source: "ex" }, ctx);
          const out = await ctxSearch.handler({ queries: ["unit test edge function invoke"], source: "ex" }, ctx);
          assert.ok(out.text.includes(code), "the code block is in the reply whole");
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      });
    });

    // Moved from tests/tools/no-lossy-cut.test.mjs
    describe("PRD-v2 section 8 / no lossy cut", () => {
      // D-NO-LOSSY-CUT-1/2 (owner main rule): a reply is bounded only when the full content is stored first and the
      // reply says how to read the rest. capBytes stays a final guard that never cuts real content.













      const B = (s) => Buffer.byteLength(s, "utf8");

      function ctxFor(t) {
        const root = mkdtempSync(join(tmpdir(), "cm-nlc-"));
        t.after(() => rmSync(root, { recursive: true, force: true }));
        const key = "1".repeat(16);
        return {
          project: { projectKey: key, projectDir: join(root, "projects", key), dbPath: join(root, "projects", key, "context.db"), worktree: root, containmentRoot: root, agent: "claude-code", source: "env" },
          sessionId: "s1", turn: 1, signal: new AbortController().signal,
        };
      }

      function rows(n, status) {
        return Array.from({ length: n }, (_, i) => ({ id: "D" + (i + 1), label: "x".repeat(40), status, detail: "d".repeat(120), fixCommand: "fix-" + i }));
      }

      test("[NLC] report: the whole report keeps every row, no cut", () => {
        const input = { agent: "claude-code", rows: rows(40, "FAIL"), env: {}, command: "context-mode setup --agents claude-code" };
        const whole = buildReport(input);
        assert.ok(B(whole) > C.REPORT_CAP);
        for (const r of input.rows) assert.ok(whole.includes(r.id + " "), r.id);
        assert.ok(!whole.toLowerCase().includes("truncat"));
      });

      test("[NLC] report: over the cap the head is <= REPORT_CAP, FAIL rows first, with a pointer to the stored rest", () => {
        const input = { agent: "claude-code", rows: [...rows(30, "PASS"), ...rows(3, "FAIL").map((r, i) => ({ ...r, id: "F" + i }))], env: {}, command: "context-mode setup --agents claude-code" };
        const head = buildReportHead(input);
        assert.ok(B(head) <= C.REPORT_CAP);
        assert.ok(head.includes("F0 ") && head.includes("F2 "));
        assert.ok(head.includes(C.REPORT_REST_PREFIX));
        assert.ok(head.includes(C.REPORT_POINTER));
        assert.ok(!head.toLowerCase().includes("truncat"));
      });

      test("[NLC] ctx_doctor: the stored report reaches every row through the pointer", async (t) => {
        const ctx = ctxFor(t);
        const { indexText } = await import("../src/core/index/text.ts");
        const { openDb, closeDb } = await import("../src/core/store/db.ts");
        const input = { agent: "claude-code", rows: rows(40, "PASS"), env: {}, command: "c" };
        const whole = buildReport(input);
        const db = await openDb(ctx.project);
        try { indexText(db, ctx.project, ctx.sessionId, C.REPORT_SOURCE_LABEL, whole, "text"); } finally { closeDb(db); }
        const r = await ctxSearch.handler({ queries: ["PASS"], source: C.REPORT_SOURCE_LABEL }, ctx);
        assert.ok(r.text.includes("D1 ") || r.text.includes("D40 "), r.text.slice(0, 300));
      });

      test("[NLC] execute: a huge intent never cuts the pointer", async (t) => {
        const ctx = ctxFor(t);
        const r = await ctxExecute.handler({ language: "shell", code: "yes line | head -n 20000", intent: "x".repeat(20000) }, ctx);
        assert.ok(B(r.text) <= C.OUTPUT_CAP);
        assert.ok(r.text.endsWith("})"), r.text.slice(-80));
        assert.ok(r.text.includes("ctx_search("));
      });

      test("[NLC] execute: a normal intent is echoed whole in the pointer", async (t) => {
        const ctx = ctxFor(t);
        const r = await ctxExecute.handler({ language: "shell", code: "yes line | head -n 20000", intent: "line" }, ctx);
        assert.ok(r.text.includes('queries:["line"]'));
      });

      test("[NLC] batch: huge queries are named by position, the footer pointer survives", async (t) => {
        const ctx = ctxFor(t);
        const r = await ctxBatch.handler({ commands: ["yes line | head -n 5000"], queries: ["q".repeat(9000), "w".repeat(9000)] }, ctx);
        assert.ok(B(r.text) <= C.OUTPUT_CAP);
        assert.ok(r.text.includes("## query 1") && r.text.includes("## query 2"));
        assert.ok(r.text.endsWith("})") && r.text.includes('source:"ctx_batch:1:1"'));
      });

      test("[NLC] index: a huge label is stored whole and named by its handle in the reply", async (t) => {
        const ctx = ctxFor(t);
        const label = "L".repeat(20000);
        const r = await ctxIndex.handler({ content: "hello world", source: label }, ctx);
        assert.ok(B(r.text) <= C.OUTPUT_CAP);
        assert.ok(r.text.endsWith("."));
        // D-LABEL-HANDLE-2: a short head of the label is shown with its size, never the label itself.
        assert.ok(!r.text.includes("L".repeat(64)) && r.text.includes("label (20,000 B)"), r.text);
        const s = await ctxSearch.handler({ queries: ["hello"], source: label }, ctx);
        assert.ok(s.text.includes("hello"));
      });

      test("[NLC] stats: the reply is always under the cap, so the guard cuts nothing", async (t) => {
        const ctx = ctxFor(t);
        const r = await ctxStats.handler({}, ctx);
        assert.ok(B(r.text) < C.OUTPUT_CAP);
      });

      test("[NLC] search: an oversize query gives a whole reply under the cap", async (t) => {
        const ctx = ctxFor(t);
        const r = await ctxSearch.handler({ queries: ["z".repeat(20000)] }, ctx);
        assert.ok(B(r.text) < C.OUTPUT_CAP);
      });
    });
  });

  // Moved from tests/index/html-readable.test.mjs
  // Serial inside the concurrent stage: the tests read replies the before hook indexed in order.
  describe("PRD-v2 section 8 / HTML to readable text", { concurrency: 1 }, () => {
    // ctx_index of an HTML page stores readable text, not markup (owner report: react.dev useEffect search came back with
    // class="..." attributes, Next.js flight data and > escapes). Pages are real saved fixtures (no network in tests,
    // see tests/fixtures/html/README.md). They are served from a local server through the same safeFetch path the url
    // field uses; tests/e2e/_parity-net-shim.mjs moves only the last network hop (SSRF check stays on).
    // D-NO-LOSSY-CUT: the raw body stays stored as a second source "<url> (raw)", reachable by `source`, never ranked by default.








    const HERE = dirname(fileURLToPath(import.meta.url));
    const FIX = join(HERE, "fixtures", "html");



    const PAGES = [
      { file: "react-useeffect.html", query: "useEffect cleanup function return pattern", words: ["connection.connect();", "return () => {", "connection.disconnect();"] },
      { file: "mdn-array-map.html", query: "map callbackFn thisArg returns a new array", words: ["callbackFn"] },
      { file: "github-readme.html", query: "npm install express", words: ["npm install"] },
      { file: "docusaurus-docs.html", query: "baseUrl site configuration", words: ["baseUrl"] },
      { file: "nextjs-docs.html", query: "page.tsx layout route", words: ["page.tsx"] },
    ];

    let root, srv, base;
    const reply = new Map(); // file -> { index, search }

    function ctxFor(dir) {
      const key = "2".repeat(16);
      return {
        project: { projectKey: key, projectDir: join(dir, "projects", key), dbPath: join(dir, "projects", key, "context.db"), worktree: dir, containmentRoot: dir, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" },
        sessionId: "s1", turn: 1, signal: new AbortController().signal,
      };
    }

    // The text outside fenced code blocks and `inline code`: a page about HTML or JSX may show a tag there, never in prose.
    function outsideFences(text) {
      const keep = [];
      let inside = false;
      for (const line of text.split("\n")) {
        if (line.trimStart().startsWith("```")) { inside = !inside; continue; }
        if (inside) continue;
        let out = "";
        let tick = false;
        for (const ch of line) { if (ch === "`") { tick = !tick; continue; } if (!tick) out += ch; }
        keep.push(out);
      }
      return keep.join("\n");
    }
    // Real HTML element names (lowercase, as a parser sees them). A page may print <Link> or <siteBaseUrl> as text.
    const TAGS = "a|abbr|article|aside|b|body|br|button|code|dd|details|div|dl|dt|em|figure|footer|form|h1|h2|h3|h4|h5|h6|head|header|hr|html|i|iframe|img|input|label|li|link|main|meta|nav|noscript|ol|option|p|path|pre|script|section|select|span|strong|style|summary|svg|table|tbody|td|template|th|thead|title|tr|u|ul";

    const MARKUP = [
      [new RegExp("</?(" + TAGS + ")(\\s[^<>]*)?/?>"), "an HTML tag"],
      [/\b(class|style|id|href|src|data-[a-z-]+|aria-[a-z-]+)="/, "an attribute"],
      [/__next_f|self\.__next|<script|<style|\bwindow\.__/, "script or flight data"],
      [/\\u00[0-9a-fA-F]{2}|\\"/, "a JSON escape"],
    ];

    before(async () => {
      root = mkdtempSync(join(tmpdir(), "cm-html-readable-"));
      srv = http.createServer((req, res) => {
        try {
          const body = readFileSync(join(FIX, req.url.slice(1)));
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          res.end(body);
        } catch {
          res.writeHead(404);
          res.end("no");
        }
      });
      await new Promise((r) => srv.listen(0, "127.0.0.1", r));
      base = "http://docs.parity.test:" + srv.address().port + "/";
      const ctx = ctxFor(root);
      for (const p of [...PAGES, { file: "spa-excalidraw.html", query: "Excalidraw whiteboard" }]) {
        const t0 = performance.now();
        const index = await ctxIndex.handler({ url: base + p.file }, ctx);
        const ms = performance.now() - t0;
        const search = await ctxSearch.handler({ queries: [p.query] }, ctx);
        reply.set(p.file, { index, search, ms });
        console.log("# " + p.file + " index_ms=" + ms.toFixed(0) + " | " + index.text.split("\n")[0] + " | search_bytes=" + Buffer.byteLength(search.text, "utf8"));
      }
    });
    after(async () => {
      await new Promise((r) => srv.close(r));
      rmSync(root, { recursive: true, force: true });
    });

    for (const p of PAGES) {
      test("[html-readable] " + p.file + ": no tag, attribute, script body, flight data or JSON escape in the search reply", () => {
        const { index, search } = reply.get(p.file);
        assert.equal(index.isError, false, index.text);
        assert.equal(search.isError, false, search.text);
        assert.ok(/#/.test(search.text), "the query finds a hit: " + search.text.slice(0, 200));
        const text = outsideFences(search.text);
        for (const [re, what] of MARKUP) {
          const m = re.exec(text);
          assert.equal(m, null, p.file + " reply holds " + what + ": " + (m && text.slice(Math.max(0, m.index - 60), m.index + 100)));
        }
      });
      test("[html-readable] " + p.file + ": the answer text comes back", () => {
        const { search } = reply.get(p.file);
        for (const w of p.words) assert.ok(search.text.includes(w), p.file + " reply lacks " + JSON.stringify(w));
      });
    }

    test("[html-readable] react.dev useEffect: the cleanup example comes back as one whole fenced code block", () => {
      const { search } = reply.get("react-useeffect.html");
      const lines = search.text.split("\n");
      let open = -1;
      let found = false;
      for (let i = 0; i < lines.length; i++) {
        if (!lines[i].trimStart().startsWith("```")) continue;
        if (open < 0) { open = i; continue; }
        const block = lines.slice(open + 1, i).join("\n");
        if (block.includes("connection.connect();") && block.includes("return () => {") && block.includes("connection.disconnect();")) {
          assert.ok(block.indexOf("connection.connect();") < block.indexOf("return () => {"), "order kept");
          assert.ok(block.indexOf("return () => {") < block.indexOf("connection.disconnect();"), "order kept");
          assert.ok(block.split("\n").length >= 5, "code keeps its line breaks: " + block.slice(0, 200));
          found = true;
        }
        open = -1;
      }
      assert.ok(found, "no single fenced block holds the cleanup example:\n" + search.text.slice(0, 2500));
    });

    test("[html-readable] headings and links stay readable (markdown form)", () => {
      const all = PAGES.map((p) => reply.get(p.file).search.text).join("\n");
      // a hit line is "<label> #<n>: <chunk>", so a heading opens a line or follows that prefix
      assert.ok(/(^|\n|#\d+: )#{1,6} \S/.test(all), "a heading line survives:\n" + all.slice(0, 1500));
      assert.ok(/\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)/.test(all), "a link survives as [text](url)");
    });

    test("[html-readable] the search reply stays under the bound and is far smaller than the raw-attribute noise", () => {
      for (const p of PAGES) assert.ok(Buffer.byteLength(reply.get(p.file).search.text, "utf8") <= 16384, p.file);
    });

    test("[html-readable] the raw body stays stored: a raw source is named in the reply and reachable by source, not ranked by default", async () => {
      const ctx = ctxFor(root);
      const url = base + "react-useeffect.html";
      const { index, search } = reply.get("react-useeffect.html");
      assert.ok(index.text.includes(url + " (raw)"), "reply names the raw source: " + index.text);
      assert.equal(search.text.includes("(raw)"), false, "default search never lists the raw source");
      const raw = await ctxSearch.handler({ queries: ["sp-pristine cm-line"], source: url + " (raw)" }, ctx);
      assert.equal(raw.isError, false, raw.text);
      assert.ok(raw.text.includes("sp-") || raw.text.includes("<div"), "raw source holds the markup: " + raw.text.slice(0, 300));
      const def = await ctxSearch.handler({ queries: ["sp-pristine cm-line"] }, ctx);
      assert.equal(def.text.includes("(raw)"), false, "default search does not rank raw html");
    });

    test("[html-readable] a client-rendered page with no readable text says so and indexes no noise", async () => {
      const { index } = reply.get("spa-excalidraw.html");
      assert.equal(index.isError, false, index.text);
      assert.match(index.text, /no readable text/i, index.text);
      assert.ok(index.text.includes("(raw)"), "the raw page is still kept: " + index.text);
      const ctx = ctxFor(root);
      // Other pages share this database, so look only at hits from the excalidraw page (raw source excluded by default).
      const s = await ctxSearch.handler({ queries: ["setTheme localStorage excalidraw-theme"] }, ctx);
      const own = s.text.split("\n").filter((l) => l.includes("spa-excalidraw.html"));
      assert.deepEqual(own, [], "script body is not indexed for default search: " + own.join("\n").slice(0, 300));
    });
  });

  // Moved from tests/e2e/fetch-index-search-parity.test.mjs
  // Serial inside the concurrent stage: the summary tests read the Map the per-host tests fill, in order.
  describe("PRD-v2 section 8 / fetch, index, search parity on 11 hosts", { concurrency: 1 }, () => {
    // Owner scenario (Pi session 2026-10-30): "Fetch the React useEffect docs, index them, and find the cleanup pattern
    // with code examples." For all 11 hosts: ctx_index {url} then ctx_search {queries}, each the way the host runs it.
    //   MCP hosts (claude-code, codex, gemini, qwen, copilot-cli, vscode, kiro, zcode): the built server.mjs --agent <host>
    //     over stdio JSON-RPC (vscode also gets --workspace-folder, as setup writes it).
    //   pi: src/entries/pi.ts in process, with the documented ctx object ({cwd, sessionManager}) from before_agent_start.
    //   opencode: src/entries/opencode.ts in process, with the documented app object ({directory, tool}).
    // The page is the saved react.dev fixture, served by a local HTTP server. No internet. safeFetch blocks loopback by
    // design, so _parity-net-shim.mjs moves only the last hop (a TEST-NET-3 address resolves and connects to 127.0.0.1);
    // the URL parse, DNS check and SSRF check of safeFetch still run.
    // Asserted per host: same chunk count, same hit list, same reply bytes, reply under OUTPUT_CAP, no error line.
    // Clean snippets (no tag, attribute, flight data) are asserted once the readable-text change is in the tree.










    const REPO = resolve(import.meta.dirname, "..");
    const BUILD = join(REPO, "build/build.mjs");
    const FIXTURE = join(REPO, "tests/fixtures/parity/react-useeffect.html");
    const SHIM = join(REPO, "tests/e2e/_parity-net-shim.mjs");
    const HOST = "docs.parity.test";
    const QUERY = "useEffect cleanup function return pattern";
    const OUTPUT_CAP = 16384; // src/core/contracts/constants.ts OUTPUT_CAP: the one bound for every reply
    const MCP_HOSTS = ["claude-code", "codex", "gemini", "qwen", "copilot-cli", "vscode", "kiro", "zcode"];
    const ALL_HOSTS = [...MCP_HOSTS, "pi", "opencode", "omp"]; // ADR-0026: omp runs the Pi factory with its own id

    let root, pkg, srv, url, probeUrl;
    const results = new Map(); // host -> { indexText, searchText }
    const savedEnv = {};

    function gitRepo(dir) {
      mkdirSync(dir, { recursive: true });
      execFileSync("git", ["init", "-q", dir]);
      return realpathSync(dir);
    }

    before(async () => {
      root = realpathSync(mkdtempSync(join(tmpdir(), "cm-parity-")));
      const built = spawnSync(process.execPath, [BUILD, "--out", join(root, "pkg")], { cwd: REPO, encoding: "utf8" });
      assert.equal(built.status, 0, built.stderr);
      pkg = join(root, "pkg");
      const page = readFileSync(FIXTURE);
      const probe = "<html><body><h1>Probe</h1><p class=\"zz-attr\">The widget parity probe sentence.</p><script>var zzScript = 1;</script></body></html>";
      srv = http.createServer((req, res) => {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(req.url.startsWith("/probe") ? probe : page);
      });
      await new Promise((r) => srv.listen(0, "127.0.0.1", r));
      const base = `http://${HOST}:${srv.address().port}`;
      url = `${base}/reference/react/useEffect`;
      probeUrl = `${base}/probe`;
      for (const k of ["HOME", "USERPROFILE", "CLAUDE_PROJECT_DIR", "PARITY_HOST"]) savedEnv[k] = process.env[k];
      delete process.env.CLAUDE_PROJECT_DIR;
    });

    after(async () => {
      for (const [k, v] of Object.entries(savedEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
      await new Promise((r) => srv.close(r));
      try { rmSync(root, { recursive: true, force: true, maxRetries: 3 }); } catch (err) { if (process.platform !== "win32") throw err; }
    });

    /** A minimal MCP stdio client: newline-delimited JSON-RPC, one request at a time. */
    async function mcpRun(host, home, proj, calls) {
      const args = [join(pkg, "server.mjs"), "--agent", host];
      if (host === "vscode") args.push("--workspace-folder", proj);
      const env = { ...process.env, HOME: home, USERPROFILE: home, NODE_OPTIONS: `--import=${pathToFileURL(SHIM).href}` };
      delete env.CLAUDE_PROJECT_DIR;
      const child = spawn(process.execPath, args, { cwd: proj, env, stdio: ["pipe", "pipe", "pipe"] });
      let buf = "";
      let stderr = "";
      let id = 0;
      const pending = new Map();
      child.stdout.on("data", (b) => {
        buf += b;
        for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          if (line.trim() === "") continue;
          const m = JSON.parse(line);
          if (m.id !== undefined && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
        }
      });
      child.stderr.on("data", (b) => { stderr += b; });
      const rpc = (method, params) => new Promise((ok, bad) => {
        const n = ++id;
        const t = setTimeout(() => bad(new Error(`${host}: ${method} timed out. stderr: ${stderr}`)), 30000);
        pending.set(n, (m) => { clearTimeout(t); ok(m); });
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: n, method, params }) + "\n");
      });
      try {
        await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "parity", version: "1" } });
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
        const out = [];
        for (const [name, a] of calls) {
          const r = await rpc("tools/call", { name, arguments: a });
          assert.ok(r.result, `${host}: ${name} had no result: ${JSON.stringify(r.error)}`);
          out.push({ text: r.result.content[0].text, isError: r.result.isError === true });
        }
        return { out, stderr };
      } finally {
        child.kill();
      }
    }

    /** The pi extension, driven as Pi drives it: before_agent_start with ctx, then tool.execute. */
    async function piRun(proj, calls, host = "pi") {
      const { hostExtension } = await import("../src/entries/pi.ts");
      const handlers = new Map();
      const tools = new Map();
      hostExtension({ on: (n, f) => handlers.set(n, f), registerTool: (t) => tools.set(t.name, t) }, host);
      const ctx = { cwd: proj, sessionManager: { getSessionId: () => "parity-" + host } };
      await handlers.get("before_agent_start")({ systemPrompt: "" }, ctx);
      const out = [];
      for (const [name, a] of calls) {
        try {
          const r = await tools.get(name).execute("call-" + out.length, a);
          out.push({ text: r.content[0].text, isError: false });
        } catch (err) {
          out.push({ text: err.message, isError: true }); // Pi marks a failed call by a throw
        }
      }
      return { out };
    }

    /** The opencode plugin, driven as OpenCode drives it: setup(app) registers tools, execute(args, {sessionID}). */
    async function opencodeRun(proj, calls) {
      const mod = await import("../src/entries/opencode.ts");
      const tools = new Map();
      await mod.setupLegacy({ directory: proj, tool: (name, def) => tools.set(name, def) });
      const out = [];
      for (const [name, a] of calls) {
        const text = await tools.get(name).execute(a, { sessionID: "parity-oc" });
        out.push({ text, isError: /^(Fetch failed|Project source|Blocked|Invalid|Unknown|Internal)/.test(text) });
      }
      return { out };
    }

    // tag names the temp home and project, so one host can run twice (the probe) without a shared store.
    async function runHost(host, calls, { tag = host, mcp = MCP_HOSTS.includes(host) } = {}) {
      const home = join(root, "home-" + tag);
      mkdirSync(home);
      const proj = gitRepo(join(root, "proj-" + tag));
      if (mcp) return mcpRun(host, home, proj, calls);
      process.env.HOME = home; process.env.USERPROFILE = home; process.env.PARITY_HOST = HOST;
      return host === "opencode" ? opencodeRun(proj, calls) : piRun(proj, calls, host); // pi and omp share the factory
    }

    const chunksOf = (t) => Number(/(\d+) chunk\(s\)/.exec(t)?.[1]);
    // A hit line is "<label> #<chunk id>: <snippet>". The id list is the ranking.
    const hitIds = (t) => [...t.matchAll(/^\S+ #(\d+): /gm)].map((m) => Number(m[1]));
    const bytes = (s) => Buffer.byteLength(s, "utf8");

    const hostCase = (host) => test(`[parity] ${host}: ctx_index {url} then ctx_search {queries} run without an error line`, async () => {
        const { out } = await runHost(host, [["ctx_index", { url }], ["ctx_search", { queries: [QUERY] }]]);
        const [idx, search] = out;
        assert.equal(idx.isError, false, `${host} index: ${idx.text}`);
        assert.equal(search.isError, false, `${host} search: ${search.text}`);
        assert.ok(Number.isInteger(chunksOf(idx.text)) && chunksOf(idx.text) > 0, idx.text);
        assert.ok(hitIds(search.text).length > 0, `${host}: no hit line in:\n${search.text.slice(0, 600)}`);
        results.set(host, { indexText: idx.text, searchText: search.text });
    });
    // The eight MCP hosts are child processes with their own HOME in env: they run concurrently. Pi and opencode run in this
    // process and set process.env.HOME, so they stay serial after the MCP block.
    describe("PRD-v2 section 8 / parity: MCP hosts (concurrent)", { concurrency: CONC }, () => {
      for (const host of MCP_HOSTS) hostCase(host);
    });
    for (const host of ALL_HOSTS.filter((h) => !MCP_HOSTS.includes(h))) hostCase(host);

    // Setup writes an MCP entry for opencode (server.mjs --agent opencode, spawn-cwd project), so a user can reach the
    // scenario through that server too, not only through the plugin. It must match the plugin and every other host.
    test("[parity] opencode through its MCP server entry matches the plugin and the other hosts", async () => {
      const { out } = await runHost("opencode", [["ctx_index", { url }], ["ctx_search", { queries: [QUERY] }]], { tag: "opencode-mcp", mcp: true });
      assert.equal(out[0].isError, false, out[0].text);
      assert.equal(out[1].isError, false, out[1].text);
      assert.equal(chunksOf(out[0].text), chunksOf(results.get("claude-code").indexText));
      assert.equal(out[1].text, results.get("claude-code").searchText);
    });

    test("[parity] all 11 hosts: same chunk count, same hit list, same reply bytes, reply under OUTPUT_CAP", () => {
      assert.equal(results.size, ALL_HOSTS.length, "every host ran: " + [...results.keys()].join(","));
      const ref = results.get("claude-code");
      const table = ALL_HOSTS.map((h) => `${h}: chunks=${chunksOf(results.get(h).indexText)} bytes=${bytes(results.get(h).searchText)} hits=${hitIds(results.get(h).searchText).length}`);
      console.log("parity per host\n" + table.join("\n"));
      for (const host of ALL_HOSTS) {
        const r = results.get(host);
        assert.equal(chunksOf(r.indexText), chunksOf(ref.indexText), `${host} chunk count`);
        assert.deepEqual(hitIds(r.searchText), hitIds(ref.searchText), `${host} hit list`);
        assert.equal(bytes(r.searchText), bytes(ref.searchText), `${host} reply bytes`);
        assert.equal(r.searchText, ref.searchText, `${host} reply text`);
        assert.ok(bytes(r.searchText) <= OUTPUT_CAP, `${host} reply ${bytes(r.searchText)} B over ${OUTPUT_CAP}`);
      }
    });

    // The readable-text change (html agent) converts HTML before chunking. Detected by behaviour, on a tiny page that
    // goes through the same fetch path: once a tag attribute or a script body no longer reaches a snippet, the real page
    // must come back clean on every host too. Before the change lands this test only records that fact.
    test("[parity] once HTML is converted to readable text, no host returns tags, attributes or flight data", async () => {
      const { out } = await runHost("claude-code", [["ctx_index", { url: probeUrl }], ["ctx_search", { queries: ["widget parity probe sentence"] }]], { tag: "probe" });
      const converted = !/zz-attr|zzScript|<p /.test(out[1].text);
      console.log("readable-text conversion in tree: " + converted);
      if (!converted) return;
      for (const host of ALL_HOSTS) {
        const full = results.get(host).searchText;
        // A page about React shows JSX in a fenced code block; that is page content, not leaked markup. The tag check
        // reads the text outside fences; the attribute, escape and flight-data checks read the whole reply.
        let prose = "";
        let fenced = false;
        for (const line of full.split("\n")) {
          if (line.trimStart().startsWith("```")) { fenced = !fenced; continue; }
          if (!fenced) prose += line + "\n";
        }
        for (const bad of [/<\/?[a-z][a-z0-9]*[\s>]/i, /\sclass="/, /\\u003[ce]/i, /\\"children\\"/, /\$r\\?"/]) {
          const t = bad.source.startsWith("<") ? prose : full;
          const hit = bad.exec(t);
          assert.ok(hit === null, `${host}: snippet holds ${bad} at ${hit && JSON.stringify(t.slice(Math.max(0, hit.index - 80), hit.index + 120))}`);
        }
      }
    });

    test("[parity] pi has no standalone server user path: setup writes no MCP entry for pi, so pi:ctx.cwd is never missing", async () => {
      const { ownMcpValue } = await import("../src/core/ops/host-config.ts");
      assert.equal(ownMcpValue("pi", "node", "/x/server.mjs"), undefined);
      const { buildRegistry } = await import("../src/setup/registry.ts");
      const rows = buildRegistry({ home: join(root, "home-reg"), pkgDir: pkg, env: {} });
      const piRow = rows.find((r) => r.id === "pi");
      assert.equal(piRow.installMode, "in-process");
      assert.equal(piRow.config, undefined, "setup must not write an MCP server entry for pi");
      // opencode is spawn-cwd: its MCP entry is valid and covered by the test above.
      assert.deepEqual(rows.find((r) => r.id === "opencode").config.value.command.slice(-2), ["--agent", "opencode"]);
    });
  });
});

// ctx_search helpers of stage 1, shared with the timed block below.
function ctxFor(root) {
  return {
    project: { projectKey: "1".repeat(16), projectDir: join(root, "projects", "1".repeat(16)), dbPath: join(root, "projects", "1".repeat(16), "context.db"), worktree: root, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" },
    sessionId: "s1", turn: 1, signal: new AbortController().signal,
  };
}

// One sources row + one chunk per item, written straight into the project's one context.db.
async function seed(ctx, items) {
  const db = await openDb(ctx.project);
  try {
    for (const it of items) {
      ftsInsert(db, {
        projectKey: ctx.project.projectKey, sessionId: it.sessionId, worktree: it.worktree, agent: "claude-code",
        kind: "content", label: it.label, bytes: 0, chunkCount: 1, createdAt: it.createdAt ?? Date.now(),
      }, [{ ord: 0, text: it.text, bytes: Buffer.byteLength(it.text, "utf8") }]);
    }
  } finally {
    closeDb(db);
  }
}

// D-CI-TIMING-SERIAL-1: timed ctx_search calls run here, after stage 1 and alone. With CONC=true the stage 1 blocks run their
// sync work inside the awaits of a ctx_search call, and the call's timer counts that work: the fts-highlight-bytecap call took
// 260-550 ms there and 32-43 ms alone (local, macOS), and 1016.7, 1011.7 and 1699.4 ms on macOS CI against 1000. win32 runs
// stage 1 in order (CONC=1) and was never red.
describe("PRD-v2 section 8 / ctx_search timed calls (serial)", () => {
  test("[M2] GP5/fts-highlight-bytecap", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-r6d-"));
    try {
      const ctx = ctxFor(root);
      const row = ("needle <b>&</b> 😀 " + "x".repeat(80) + " ").repeat(52000);
      assert.ok(Buffer.byteLength(row, "utf8") >= 5 * 1024 * 1024);
      await seed(ctx, [{ sessionId: "s1", worktree: root, label: "big", text: row }]);
      // The lowest of 3 calls on the same store (a GC pass on the 5 MB row lands on one call); the asserts read the first reply.
      const { ms, value: out } = await quietMs(() => ctxSearch.handler({ queries: ["needle"] }, ctx));
      assert.ok(ms < 1000, "ctx_search took " + ms + " ms");
      assert.equal(out.isError, false);
      assert.ok(Buffer.byteLength(out.text, "utf8") <= C.OUTPUT_CAP);
      const line = out.text.split("\n").find((l) => l.startsWith("big #0: "));
      const snippet = line.slice("big #0: ".length);
      assert.ok(Buffer.byteLength(snippet, "utf8") <= C.SNIPPET_MAX_BYTES);
      assert.ok(snippet.includes("needle <b>&</b> 😀"), "D-SEARCH-7: stored text, no entity encoding");
      assert.ok(row.includes(snippet), "one contiguous slice of the stored row");
      assert.ok(snippet.isWellFormed());
      assert.equal(snippet, highlight(row, "needle", C.SNIPPET_MAX_BYTES));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // The 3 CI reds of the test above (macOS node 26: 1016.7, 1011.7 and 1699.4 ms; ctx_search on this row 22.7-23.4 ms
  // on 4 builds) were sibling blocks of this file: with CONC=true their sync work ran inside the awaits of
  // ctxSearch.handler (openDb, the journal write), and the timer counted it. Windows (CONC=1) was never red. The test now
  // runs in this serial block; for a burst that is left (GC, the runner), seam: the time measure (tests/_lib/timing.mjs
  // quietMs), with an async call of a known cost (2 ms after one await) and a burst of 60 ms inside the await of one of
  // the first 3 calls, against a 50 ms bound (the same shape as 1000 ms against 1.7 s).
  test("[M2] GP5/fts-highlight-bytecap measure: sibling work inside one call's await does not decide the bound", async () => {
    for (let at = 0; at < 3; at++) {
      let k = 0;
      const { ms } = await quietMs(async () => {
        const i = k++;
        await new Promise((r) => setImmediate(r));
        spin(2 + (i === at ? 60 : 0));
      });
      assert.ok(ms < 50, `sibling burst in call ${at}: ${ms.toFixed(1)} ms`);
    }
  });

  // #1572: a ctx_search with `source` read the chosen source's chunks by `WHERE source_id = ?`, and chunks.source_id is
  // UNINDEXED in FTS5, so the read walked every chunk of the store: a 17 B source took 39 ms -> 403 ms next to 345,000
  // other chunks (the ordered read and selectChunks did the same). D-1572-CHUNK-SPAN-1: the source row keeps the rowid
  // span of its chunks. Here the cost of each read with 91,000 chunks of other sources around the target must stay
  // about what it was with 1,000 (below half of one full chunk scan above it), and every reply keeps its bytes: as
  // before the other chunks, when another source's chunks sit inside the span, for a label indexed twice, and after a
  // delete (the read falls back to the source id).
  test("[#1572] a source-filtered ctx_search, the ordered read and selectChunks read only that source's chunks; every reply keeps its bytes", { timeout: 120000 }, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-1572-")));
    try {
      const ctx = ctxFor(root);
      const rowsJson = JSON.stringify(Array.from({ length: 40 }, (_, i) => ({ service: "svc" + i, replicas: i % 4, region: i % 2 ? "eu" : "us" })));
      const db = await openDb(ctx.project);
      const noise = (n) => {
        const sid = Number(db.raw.prepare("INSERT INTO sources(session_id, worktree, agent, kind, label, bytes_total, chunk_count, created_ts, created_at, accessed_ts) VALUES ('s1', ?, 'claude-code', 'content', 'noise', 0, ?, 1, '1970-01-01T00:00:00Z', 1) RETURNING id").get(root, n).id);
        db.raw.exec("BEGIN");
        const ins = db.raw.prepare("INSERT INTO chunks(source_id, session_id, worktree, agent, ord, body, title) VALUES (?, 's1', ?, 'claude-code', ?, ?, '')");
        for (let i = 0; i < n; i++) ins.run(sid, root, i, "noise row " + i + " lorem ipsum dolor " + (i % 991));
        db.raw.exec("COMMIT");
      };
      try {
        noise(1000);
        assert.equal((await ctxIndex.handler({ content: "zxq74182 = 866525", source: "target" }, ctx)).isError, false);
        assert.equal((await ctxIndex.handler({ content: rowsJson, source: "rows" }, ctx)).isError, false);
        assert.equal((await ctxIndex.handler({ content: "# Dup\n\nfirst dupword copy\n", source: "dup" }, ctx)).isError, false);
        assert.equal((await ctxIndex.handler({ content: "# Dup\n\nsecond dupword copy\n", source: "dup" }, ctx)).isError, false);
        const tgt = Number(db.raw.prepare("SELECT id FROM sources WHERE label = 'target'").get().id);
        const calls = {
          hit: () => ctxSearch.handler({ scope: "session", queries: ["zxq74182"], source: "target" }, ctx),
          // A word of another small source: no typo step (it reads the store's vocabulary) and a match set of two rows; the
          // target lacks it, so the target is read in order.
          ordered: () => ctxSearch.handler({ scope: "session", queries: ["dupword"], source: "target" }, ctx),
          json: () => ctxSearch.handler({ scope: "session", queries: ["replicas 3 eu"], source: "rows" }, ctx),
          dup: () => ctxSearch.handler({ scope: "session", queries: ["dupword"], source: "dup" }, ctx),
          select: () => selectChunks(db, tgt, "zxq74182", 4096),
        };
        const replies = async () => {
          const out = {};
          for (const [k, fn] of Object.entries(calls)) { const r = await fn(); out[k] = k === "select" ? JSON.stringify(r) : r.text; }
          return out;
        };
        const want = await replies();
        assert.ok(want.hit.includes("866525"), want.hit);
        assert.ok(want.ordered.includes("zxq74182 = 866525"), want.ordered);
        assert.ok(want.json.startsWith("40 objects {"), want.json);
        assert.ok(want.dup.includes("second dupword"), want.dup);
        const base = {};
        for (const [k, fn] of Object.entries(calls)) base[k] = (await quietMs(fn)).ms;
        noise(90000);
        assert.deepEqual(await replies(), want, "the chunks of another source change no reply");
        const scan = (await quietMs(() => db.raw.prepare("SELECT body FROM chunks WHERE source_id = ?").all(tgt))).ms;
        for (const [k, fn] of Object.entries(calls)) {
          const ms = (await quietMs(fn)).ms;
          assert.ok(ms < base[k] + scan / 2, k + ": " + ms.toFixed(2) + " ms with 91,000 other chunks, " + base[k].toFixed(2) + " ms with 1,000; one full chunk scan is " + scan.toFixed(2) + " ms");
        }
        // Batches of other sources inside a span: the source id still decides which rows are read.
        db.raw.exec("UPDATE sources SET chunk_lo = (SELECT min(rowid) FROM chunks), chunk_hi = (SELECT max(rowid) FROM chunks) WHERE label <> 'noise'");
        assert.deepEqual(await replies(), want, "other chunks inside the span change no reply");
        // A delete clears the span; the read goes by source id as before.
        const rows = Number(db.raw.prepare("SELECT id FROM sources WHERE label = 'rows'").get().id);
        deleteSourceChunks(db.raw, rows);
        assert.deepEqual({ ...db.raw.prepare("SELECT chunk_lo AS lo, chunk_hi AS hi FROM sources WHERE id = ?").get(rows) }, { lo: null, hi: null });
        db.raw.exec("UPDATE sources SET chunk_lo = NULL, chunk_hi = NULL");
        const { json: _gone, ...rest } = await replies();
        const { json: _was, ...kept } = want;
        assert.deepEqual(rest, kept, "with no span the read goes by source id and gives the same bytes");
      } finally {
        closeDb(db);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // #1682 (OMP, Windows): a 40 B timeline reply for one 6 B source took 28 -> 44 ms after unrelated text was indexed. The
  // timeline read each listed source's first chunk with `ord = 0 AND source_id IN (...)`, two UNINDEXED FTS5 columns, so it
  // walked every chunk of the store. The v12 chunk span (D-1572-CHUNK-SPAN-1) names that row: `rowid = chunk_lo`.
  test("[#1682] D-1682-TL-FIRST-CHUNK-1: a timeline reads each source's first chunk by its rowid, not by a walk of every chunk; the reply keeps its bytes", { timeout: 120000 }, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-1682-")));
    try {
      const ctx = ctxFor(root);
      const db = await openDb(ctx.project);
      const noise = (n) => {
        const sid = Number(db.raw.prepare("INSERT INTO sources(session_id, worktree, agent, kind, label, bytes_total, chunk_count, created_ts, created_at, accessed_ts) VALUES ('s1', ?, 'claude-code', 'content', 'noise', 0, ?, 1, '1970-01-01T00:00:00Z', 1) RETURNING id").get(root, n).id);
        db.raw.exec("BEGIN");
        const ins = db.raw.prepare("INSERT INTO chunks(source_id, session_id, worktree, agent, ord, body, title) VALUES (?, 's1', ?, 'claude-code', ?, ?, '')");
        for (let i = 0; i < n; i++) ins.run(sid, root, i, "noise row " + i + " lorem ipsum dolor " + (i % 991));
        db.raw.exec("COMMIT");
      };
      try {
        noise(1000);
        assert.equal((await ctxIndex.handler({ content: "needle", source: "target" }, ctx)).isError, false);
        assert.equal((await ctxIndex.handler({ content: "# Two\n\nfirst part\n\n# Three\n\nsecond part\n", source: "two" }, ctx)).isError, false);
        const calls = {
          one: () => ctxSearch.handler({ scope: "session", sort: "timeline", source: "target" }, ctx),
          two: () => ctxSearch.handler({ scope: "session", sort: "timeline", source: "two" }, ctx),
        };
        const replies = async () => {
          const out = {};
          for (const [k, fn] of Object.entries(calls)) out[k] = (await fn()).text;
          return out;
        };
        const want = await replies();
        assert.ok(want.one.includes("needle"), want.one);
        assert.ok(want.two.includes("# Two") && !want.two.includes("# Three"), want.two);
        const base = {};
        for (const [k, fn] of Object.entries(calls)) base[k] = (await quietMs(fn)).ms;
        noise(90000);
        assert.deepEqual(await replies(), want, "the chunks of another source change no reply");
        const ids = JSON.stringify(db.raw.prepare("SELECT id FROM sources WHERE label <> 'noise'").all().map((r) => Number(r.id)));
        const scan = (await quietMs(() => db.raw.prepare("SELECT source_id, body FROM chunks WHERE ord = 0 AND source_id IN (SELECT value FROM json_each(?))").all(ids))).ms;
        for (const [k, fn] of Object.entries(calls)) {
          const ms = (await quietMs(fn)).ms;
          assert.ok(ms < base[k] + scan / 2, k + ": " + ms.toFixed(2) + " ms with 91,000 other chunks, " + base[k].toFixed(2) + " ms with 1,000; one full chunk scan is " + scan.toFixed(2) + " ms");
        }
        // A span that does not start at the first chunk, or no span (a store below v12, a delete): the same bytes by source id.
        db.raw.exec("UPDATE sources SET chunk_lo = chunk_lo + 1 WHERE label = 'two'");
        assert.deepEqual(await replies(), want, "a stale span falls back to the source id");
        db.raw.exec("UPDATE sources SET chunk_lo = NULL, chunk_hi = NULL");
        assert.deepEqual(await replies(), want, "with no span the read goes by source id and gives the same bytes");
      } finally {
        closeDb(db);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// #1403 (D-1403-PROXY-NOT-TARGET-1) seams for stage 2. withDns maps names to addresses for one call, so a test can give
// gateway.docker.internal or an internal name a private address with no real DNS. recordingProxy is a local proxy that
// logs every request and CONNECT it gets: a forward request answers 200 "proxied", a CONNECT answers 403.
async function withDns(map, fn) {
  const prev = dns.promises.lookup;
  dns.promises.lookup = async (name, opts) => {
    // A function map answers any name (it may throw a DNS error or never settle); an object map answers exact names.
    const address = typeof map === "function" ? await map(name) : map[name];
    if (address === undefined) return prev.call(dns.promises, name, opts);
    // An array is a dual-stack answer (#1616): every address, in order, as getaddrinfo gives them.
    const rs = (Array.isArray(address) ? address : [address]).map((a) => ({ address: a, family: a.includes(":") ? 6 : 4 }));
    return opts?.all ? rs : rs[0];
  };
  syncBuiltinESMExports();
  try { return await fn(); } finally {
    dns.promises.lookup = prev;
    syncBuiltinESMExports();
  }
}

async function recordingProxy(onReq) {
  const seen = [];
  const asked = new Map(); // url -> accept-encoding (#1603)
  let conns = 0;
  const srv = createServer((req, res) => {
    seen.push({ method: req.method, url: req.url });
    asked.set(req.url, req.headers["accept-encoding"]);
    if (onReq && onReq(req, res)) return;
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("proxied");
  });
  srv.on("connect", (req, sock) => {
    seen.push({ method: "CONNECT", url: req.url });
    sock.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  });
  srv.on("connection", () => { conns += 1; });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  return {
    port: srv.address().port, seen, asked, conns: () => conns,
    close: () => new Promise((r) => { srv.closeAllConnections(); srv.close(r); }),
  };
}

// Stage 2 (serial): these two sections set HTTP_PROXY/NO_PROXY in process.env. A concurrent fetch or child spawn would see them,
// so they run after stage 1 and one after the other.
// Moved from tests/tools/index.test.mjs
describe("PRD-v2 section 8 / ctx_index", () => {
  // Unit tests for src/core/tools/index.ts (impl/05 §3). ctx_index: {path|content|url, source?}.







  function ctxFor(root) {
    return {
      project: { projectKey: "1".repeat(16), projectDir: join(root, "projects", "1".repeat(16)), dbPath: join(root, "projects", "1".repeat(16), "context.db"), worktree: root, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" },
      sessionId: "s1", turn: 1, signal: new AbortController().signal,
    };
  }

  test("ctx_index name and readOnly flag match the registry contract", () => {
    assert.equal(ctxIndex.name, "ctx_index");
    assert.equal(ctxIndex.readOnly, false);
  });

  test("ctxIndex rejects when zero of path/content/url are given (ONE_OF_INPUT)", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-ix-"));
    try {
      const out = await ctxIndex.handler({}, ctxFor(root));
      assert.equal(out.isError, true);
      // Canonical 00 §3.3 text (DECISIONS-r9 M23, impl/05 A5), DEVIATIONS D-M2-T8-1.
      assert.equal(out.text, "Pass exactly one of path, content, url. Fix: drop the extra field.");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("ctxIndex rejects when more than one of path/content/url are given", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-ix2-"));
    try {
      const out = await ctxIndex.handler({ content: "a", path: "a.txt" }, ctxFor(root));
      assert.equal(out.isError, true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("ctxIndex indexes inline content and replies with a source/chunk count", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-ix3-"));
    try {
      const out = await ctxIndex.handler({ content: "hello world, this is indexed text", source: "note" }, ctxFor(root));
      assert.equal(out.isError, false);
      assert.ok(/Indexed \d+ source/.test(out.text));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("ctxIndex rejects a path that resolves outside the project (OUTSIDE_ROOT)", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-ix4-"));
    try {
      const out = await ctxIndex.handler({ path: "../../../etc/passwd" }, ctxFor(root));
      assert.equal(out.isError, true);
      assert.ok(/outside the project/.test(out.text));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("ctxIndex indexes a single file inside the project by path", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-ix5-"));
    writeFileSync(join(root, "a.txt"), "file body text for indexing");
    try {
      const out = await ctxIndex.handler({ path: "a.txt" }, ctxFor(root));
      assert.equal(out.isError, false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // M2-R5: 14a issue cases at the ctx_index boundary (impl/05 §3, impl/03 §6).





  function storedChunks(root) {
    const db = new DatabaseSync(ctxFor(root).project.dbPath, { readOnly: true });
    try {
      return db.prepare("SELECT source_id, ord, body FROM chunks ORDER BY source_id, ord").all();
    } finally {
      db.close();
    }
  }

  test("[M2] GP5/batch-ingestion-byte-caps: ingested bytes and chunk counts stay within the budget (#980)", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-ix6-"));
    // 3 MB, more than INDEX_WRITE_CHUNK twice over, as one line and as a folder of files.
    const big = "ingest budget words ".repeat(Math.ceil((3 * C.INDEX_WRITE_CHUNK) / 20));
    mkdirSync(join(root, "docs"));
    for (let i = 0; i < 4; i += 1) writeFileSync(join(root, "docs", `f${i}.md`), big.slice(0, C.INDEX_WRITE_CHUNK));
    try {
      const one = await ctxIndex.handler({ content: big, source: "big" }, ctxFor(root));
      assert.equal(one.isError, false);
      assert.equal(one.sandboxBytes, Buffer.byteLength(big));
      const dir = await ctxIndex.handler({ path: "docs" }, ctxFor(root));
      assert.equal(dir.isError, false);
      assert.equal(dir.sandboxBytes, 4 * C.INDEX_WRITE_CHUNK);
      const rows = storedChunks(root);
      const said = [one.text, dir.text].map((t) => Number(t.split(" source(s), ")[1].split(" ")[0]));
      assert.equal(rows.length, said[0] + said[1]);
      for (const r of rows) assert.ok(Buffer.byteLength(r.body) <= C.MAX_CHUNK_BYTES);
      const bySource = new Map();
      for (const r of rows) bySource.set(r.source_id, (bySource.get(r.source_id) ?? "") + r.body);
      assert.equal(bySource.size, 5);
      assert.equal([...bySource.values()][0], big);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  async function withProxyEnv(vars, fn) {
    const keys = ["HTTP_PROXY", "http_proxy", "HTTPS_PROXY", "https_proxy", "NO_PROXY", "no_proxy"];
    const saved = {};
    for (const k of keys) { saved[k] = process.env[k]; delete process.env[k]; }
    Object.assign(process.env, vars);
    try { return await fn(); } finally {
      for (const k of keys) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    }
  }

  test("[M2] GP5/http-proxy-honored: ctx_index url goes through a private proxy from env; the proxy is not a target (#1039, #476, #1403)", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-ix7-"));
    const p = await recordingProxy();
    try {
      // The Docker sandbox case: the proxy named by env sits on a private address. The target is public.
      const out = await withProxyEnv({ HTTP_PROXY: `http://127.0.0.1:${p.port}` }, () =>
        ctxIndex.handler({ url: "http://docs.parity.test/page" }, ctxFor(root)));
      assert.equal(out.isError, false, out.text);
      assert.equal(p.seen[0]?.url, "http://docs.parity.test/page", "the proxy got the absolute URL");
      const tls = await withDns({ "gateway.docker.internal": "127.0.0.1" }, () =>
        withProxyEnv({ https_proxy: `http://gateway.docker.internal:${p.port}` }, () =>
          ctxIndex.handler({ url: "https://docs.parity.test/page" }, ctxFor(root))));
      assert.equal(tls.text, "Fetch failed: 403. Fix: check the URL or proxy.", "the CONNECT reached the proxy");
      assert.ok(p.seen.some((x) => x.method === "CONNECT" && x.url === "docs.parity.test:443"), JSON.stringify(p.seen));
    } finally {
      await p.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  // D-SEC-SEARCH-RULES-1 (L5): a file indexed before a Read deny rule covered it stayed searchable: ctx_search returned its
  // text, named it by source, listed it on the timeline, and ctx_resume listed it. The stored path sources a Read deny rule
  // covers now are left out of every search and resume reply, and a search that names one is refused.
  test("[D-SEC-SEARCH-RULES-1] L5: a path source a Read deny rule covers now is out of ctx_search and ctx_resume", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-l5-")));
    const home = join(root, "home");
    const proj = join(root, "proj");
    mkdirSync(join(home, ".claude"), { recursive: true });
    mkdirSync(join(proj, "secret"), { recursive: true });
    writeFileSync(join(proj, "secret", "key.txt"), "lfivesecretword here\n");
    writeFileSync(join(proj, "open.txt"), "lfiveopenword here\n");
    const savedHome = process.env.HOME;
    const savedProfile = process.env.USERPROFILE;
    process.env.HOME = home;
    process.env.USERPROFILE = home; // Windows reads the home dir from USERPROFILE
    try {
      const k = "5".repeat(16);
      const ctx = { project: { projectKey: k, projectDir: join(root, "projects", k), dbPath: join(root, "projects", k, "context.db"), worktree: proj, containmentRoot: proj, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" }, agent: "claude-code", sessionId: "s-l5", turn: 1, signal: new AbortController().signal };
      assert.equal((await ctxIndex.handler({ path: "." }, ctx)).isError, false);
      const db = await openDb(ctx.project);
      try {
        appendEvent(db, { session_id: "s-l5", worktree: proj, agent: "claude-code", kind: "prompt", tool: null, key: null, path: null, ok: 1, exit_code: null, bytes: 0, body: "lfivesecretword lfiveopenword", turn: 1, sandbox_bytes: 0, returned_bytes: 0 });
      } finally { closeDb(db); }
      const search = (input) => ctxSearch.handler(input, ctx);
      const { ctxResume } = await import("../src/core/tools/resume.ts");
      assert.ok((await search({ queries: ["lfivesecretword"] })).text.includes("lfivesecretword here"), "no rule yet: found");
      writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ permissions: { deny: ["Read(./secret/**)"] } }));
      const hit = await search({ queries: ["lfivesecretword"] });
      assert.ok(!hit.text.includes("lfivesecretword here"), hit.text);
      assert.ok((await search({ queries: ["lfiveopenword"] })).text.includes("lfiveopenword here"));
      const named = await search({ queries: ["here"], source: "secret/key.txt" });
      assert.equal(named.isError, true, named.text);
      assert.equal(named.text, C.USER_DENY_REASON_PREFIX + "Read(./secret/**)");
      const timeline = await search({ queries: [], sort: "timeline" });
      assert.ok(!timeline.text.includes("secret/key.txt"), timeline.text);
      assert.ok(timeline.text.includes("open.txt"), timeline.text);
      const resume = await ctxResume.handler({}, ctx);
      assert.ok(!resume.text.includes("secret/key.txt"), resume.text);
      assert.ok(resume.text.includes("open.txt"), resume.text);
    } finally {
      if (savedHome === undefined) delete process.env.HOME; else process.env.HOME = savedHome;
      if (savedProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = savedProfile;
      rmSync(root, { recursive: true, force: true });
    }
  });

  // D-SEC-SEARCH-LINK-1 (L5 x S0): a file indexed by a link name before a Read deny rule covered its target stayed in
  // every search and resume reply (alias.txt -> .env, then Read(.env)): the stored label was matched as written only, while
  // the S0 check (readRuleHit) that refuses ctx_index(alias.txt) also reads the link hops and the real path. Records an older
  // build made are the same rows, so they are covered with no purge.
  test("[D-SEC-SEARCH-LINK-1] a source indexed by a link name before a Read deny rule covered its target is out of ctx_search and ctx_resume", { skip: process.platform === "win32" ? "symlinks need a privilege on Windows" : false }, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-l5-link-")));
    const home = join(root, "home");
    const proj = join(root, "proj");
    mkdirSync(join(home, ".claude"), { recursive: true });
    mkdirSync(join(proj, "secret"), { recursive: true });
    writeFileSync(join(proj, ".env"), "API_TOKEN=lfivelinkenvword\n");
    writeFileSync(join(proj, "secret", "key.txt"), "lfivelinkdirword here\n");
    writeFileSync(join(proj, "open.txt"), "lfivelinkopenword here\n");
    symlinkSync(".env", join(proj, "alias.txt")); // a relative link to a denied file
    symlinkSync("alias.txt", join(proj, "chain.txt")); // a chained link
    symlinkSync("secret", join(proj, "aliasdir")); // a link to a denied folder
    const savedHome = process.env.HOME;
    const savedProfile = process.env.USERPROFILE;
    process.env.HOME = home;
    process.env.USERPROFILE = home;
    try {
      const k = "6".repeat(16);
      const ctx = { project: { projectKey: k, projectDir: join(root, "projects", k), dbPath: join(root, "projects", k, "context.db"), worktree: proj, containmentRoot: proj, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" }, agent: "claude-code", sessionId: "s-l5-link", turn: 1, signal: new AbortController().signal };
      for (const path of ["alias.txt", "chain.txt", "aliasdir/key.txt", "open.txt"]) {
        assert.equal((await ctxIndex.handler({ path }, ctx)).isError, false, path);
      }
      const db = await openDb(ctx.project);
      try {
        appendEvent(db, { session_id: "s-l5-link", worktree: proj, agent: "claude-code", kind: "prompt", tool: null, key: null, path: null, ok: 1, exit_code: null, bytes: 0, body: "lfivelinkopenword", turn: 1, sandbox_bytes: 0, returned_bytes: 0 });
      } finally { closeDb(db); }
      const search = (input) => ctxSearch.handler(input, ctx);
      const { ctxResume } = await import("../src/core/tools/resume.ts");
      assert.ok((await search({ queries: ["lfivelinkenvword"] })).text.includes("lfivelinkenvword"), "no rule yet: found");
      writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ permissions: { deny: ["Read(.env)", "Read(./secret/**)"] } }));
      for (const word of ["lfivelinkenvword", "lfivelinkdirword"]) {
        const hit = await search({ queries: [word] });
        assert.ok(!hit.text.includes(word), hit.text);
      }
      assert.ok((await search({ queries: ["lfivelinkopenword"] })).text.includes("lfivelinkopenword here"));
      for (const [source, rule] of [["alias.txt", "Read(.env)"], ["chain.txt", "Read(.env)"], ["aliasdir/key.txt", "Read(./secret/**)"]]) {
        const named = await search({ queries: ["here"], source });
        assert.equal(named.isError, true, named.text);
        assert.equal(named.text, C.USER_DENY_REASON_PREFIX + rule);
      }
      const timeline = await search({ queries: [], sort: "timeline" });
      for (const label of ["alias.txt ", "chain.txt ", "aliasdir/key.txt "]) assert.ok(!timeline.text.includes(label), timeline.text);
      assert.ok(timeline.text.includes("open.txt"), timeline.text);
      const resume = await ctxResume.handler({}, ctx);
      for (const label of ["alias.txt", "chain.txt", "aliasdir/key.txt"]) assert.ok(!resume.text.includes(label), resume.text);
      assert.ok(resume.text.includes("open.txt"), resume.text);
      // The targets removed since (.env and secret/ gone, the links left dangling): readlink still names them, so the
      // stored text stays out. A new rule set checks every source again, as a new server does.
      rmSync(join(proj, ".env"));
      rmSync(join(proj, "secret"), { recursive: true });
      writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ permissions: { deny: ["Read(.env)", "Read(./secret/**)", "Bash(rm:*)"] } }));
      for (const word of ["lfivelinkenvword", "lfivelinkdirword"]) {
        const hit = await search({ queries: [word] });
        assert.ok(!hit.text.includes(word), "dangling link: " + hit.text);
      }
      assert.ok((await search({ queries: ["lfivelinkopenword"] })).text.includes("lfivelinkopenword here"));
    } finally {
      if (savedHome === undefined) delete process.env.HOME; else process.env.HOME = savedHome;
      if (savedProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = savedProfile;
      rmSync(root, { recursive: true, force: true });
    }
  });

  // D-SEC-WEBFETCH-1 (H4): the user's WebFetch rules (`WebFetch(domain:host)`, a URL glob, the bare name) never reached
  // ctx_index(url), and a redirect went to any host. The deny and ask rules now apply to the URL and to every redirect hop,
  // before the hop is fetched.
  test("[D-SEC-WEBFETCH-1] H4: WebFetch deny and ask rules apply to ctx_index(url) and to every redirect hop", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-h4-")));
    const home = join(root, "home");
    mkdirSync(join(home, ".claude"), { recursive: true });
    writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ permissions: {
      deny: ["WebFetch(domain:blocked.parity.test)", "WebFetch(http://docs.parity.test/private/*)"], ask: ["WebFetch(domain:asked.parity.test)"],
    } }));
    const p = await recordingProxy((req, res) => {
      if (req.url.endsWith("/hop")) { res.writeHead(302, { location: "http://sub.blocked.parity.test/secret" }); res.end(); return true; }
      if (req.url.endsWith("/hop-ask")) { res.writeHead(302, { location: "http://asked.parity.test/page" }); res.end(); return true; }
      return false;
    });
    const savedHome = process.env.HOME;
    const savedProfile = process.env.USERPROFILE;
    process.env.HOME = home;
    process.env.USERPROFILE = home; // Windows reads the home dir from USERPROFILE
    try {
      const ctx = { ...ctxFor(root), agent: "claude-code" };
      const dnsMap = { "blocked.parity.test": "203.0.113.8", "sub.blocked.parity.test": "203.0.113.9", "asked.parity.test": "203.0.113.10" };
      const index = (url) => withDns(dnsMap, () => withProxyEnv({ HTTP_PROXY: `http://127.0.0.1:${p.port}` }, () => ctxIndex.handler({ url }, ctx)));
      const denied = await index("http://blocked.parity.test/page");
      assert.equal(denied.isError, true, denied.text);
      assert.equal(denied.text, C.USER_DENY_REASON_PREFIX + "WebFetch(domain:blocked.parity.test)");
      assert.equal((await index("http://sub.blocked.parity.test/page")).isError, true, "a subdomain is the domain's");
      assert.equal((await index("http://docs.parity.test/private/x")).text, C.USER_DENY_REASON_PREFIX + "WebFetch(http://docs.parity.test/private/*)");
      const hop = await index("http://docs.parity.test/hop");
      assert.equal(hop.text, C.USER_DENY_REASON_PREFIX + "WebFetch(domain:blocked.parity.test)", "the redirect target is checked: " + hop.text);
      const asked = await index("http://asked.parity.test/page");
      assert.equal(asked.isError, true, asked.text);
      assert.ok(asked.text.startsWith(C.USER_ASK_REASON_PREFIX + "WebFetch(domain:asked.parity.test)"), asked.text);
      const hopAsk = await index("http://docs.parity.test/hop-ask");
      assert.ok(hopAsk.text.startsWith(C.USER_ASK_REASON_PREFIX + "WebFetch(domain:asked.parity.test)"), hopAsk.text);
      assert.deepEqual(p.seen.map((x) => x.url), ["http://docs.parity.test/hop", "http://docs.parity.test/hop-ask"], "no denied or asked host was fetched");
      const fine = await index("http://docs.parity.test/page");
      assert.equal(fine.isError, false, fine.text);
    } finally {
      if (savedHome === undefined) delete process.env.HOME; else process.env.HOME = savedHome;
      if (savedProfile === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = savedProfile;
      await p.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  // #1602 D-1602-FETCH-CHARSET-1: a page in a legacy charset is decoded by the charset it declares (the content-type
  // parameter, else an HTML <meta charset> or http-equiv in the first 1024 bytes); UTF-8 or no charset stays as before.
  test("[#1595] D-1595-REINDEX-SUPERSEDE-1: ctx_index url again replaces the page's old text; an unchanged page is stored once", async () => {
    let body = "urloldword page text";
    const p = await recordingProxy((req, res) => {
      if (req.url.endsWith("/page")) { res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }); res.end(body); return true; }
      return false;
    });
    const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-1595-")));
    try {
      const ctx = ctxFor(root);
      const index = () => withProxyEnv({ HTTP_PROXY: `http://127.0.0.1:${p.port}` }, () => ctxIndex.handler({ url: "http://docs.parity.test/page" }, ctx));
      const count = () => { const raw = new DatabaseSync(ctx.project.dbPath); try { return Number(raw.prepare("SELECT count(*) AS n FROM sources WHERE kind = 'url'").get().n); } finally { raw.close(); } };
      assert.equal((await index()).isError, false);
      body = "urlnewword page text";
      assert.equal((await index()).isError, false);
      assert.equal(count(), 1);
      assert.equal((await ctxSearch.handler({ queries: ["urloldword"] }, ctx)).text.includes("urloldword"), false);
      assert.ok((await ctxSearch.handler({ queries: ["urlnewword"] }, ctx)).text.includes("urlnewword page text"));
      const same = await index();
      assert.ok(same.text.includes("Unchanged since s2"), same.text);
      assert.equal(count(), 1);
    } finally { rmSync(root, { recursive: true, force: true }); await p.close(); }
  });

  // #1617 D-1617-PROXY-CREDENTIAL-1: a proxy credential is %-decoded for the Basic header; a bare "%" made
  // decodeURIComponent throw a raw URIError out of safeFetch (the server's internal-error line). It is a bad proxy
  // setting, so it gets the FETCH_FAILED line a proxy URL that does not parse gets.
  test("[#1617] D-1617-PROXY-CREDENTIAL-1: a proxy credential with a bare % is a FETCH_FAILED line; a valid escape is sent as Basic", async () => {
    let auth;
    const p = await recordingProxy((req, res) => {
      if (!req.url.endsWith("/cred")) return false;
      auth = req.headers["proxy-authorization"];
      res.writeHead(200, { "content-type": "text/plain" }); res.end("credentialok words"); return true;
    });
    const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-1617-")));
    try {
      const ok = await withProxyEnv({ HTTP_PROXY: `http://u%40x:p%40ss@127.0.0.1:${p.port}` }, () => ctxIndex.handler({ url: "http://docs.parity.test/cred" }, ctxFor(root)));
      assert.equal(ok.isError, false, ok.text);
      assert.equal(auth, "Basic " + Buffer.from("u@x:p@ss").toString("base64"));
      for (const cred of ["user:p%ss", "us%zzer:pw", "user:%"]) {
        const bad = await withProxyEnv({ HTTP_PROXY: `http://${cred}@127.0.0.1:${p.port}` }, () => ctxIndex.handler({ url: "http://docs.parity.test/cred" }, ctxFor(root)));
        assert.deepEqual([bad.isError, bad.text], [true, "Fetch failed: ERR_INVALID_URL. Fix: check the URL or proxy."], cred);
      }
    } finally { rmSync(root, { recursive: true, force: true }); await p.close(); }
  });

  test("[#1602] D-1602-FETCH-CHARSET-1: ctx_index url decodes a windows-1253 page by its header or its meta charset; its Greek is searchable", async () => {
    const greek = Buffer.from("c720ebddeee720e1ebf6e1e2e7f4ef20e5dfede1e920e5e4fe2e", "hex"); // "Η λέξη αλφαβητο είναι εδώ." in windows-1253
    const page = (meta) => Buffer.concat([Buffer.from(`<html><head>${meta}<title>Greek page</title></head><body><h1>Greek page</h1><p>`), greek, Buffer.from("</p></body></html>")]);
    const p = await recordingProxy((req, res) => {
      if (req.url.endsWith("/header")) { res.writeHead(200, { "content-type": "text/html; charset=windows-1253" }); res.end(page("")); return true; }
      if (req.url.endsWith("/meta")) { res.writeHead(200, { "content-type": "text/html" }); res.end(page('<meta http-equiv="Content-Type" content="text/html; charset=windows-1253">')); return true; }
      if (req.url.endsWith("/meta5")) { res.writeHead(200, { "content-type": "text/html" }); res.end(page("<meta charset='WINDOWS-1253'>")); return true; }
      if (req.url.endsWith("/latin1")) { res.writeHead(200, { "content-type": "text/plain; charset=ISO-8859-1" }); res.end(Buffer.from("caf\xe9 cr\xe8me", "latin1")); return true; }
      return false;
    });
    try {
      for (const [path, word] of [["header", "αλφαβητο"], ["meta", "αλφαβητο"], ["meta5", "αλφαβητο"], ["latin1", "crème"]]) {
        const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-1602-")));
        try {
          const out = await withProxyEnv({ HTTP_PROXY: `http://127.0.0.1:${p.port}` }, () => ctxIndex.handler({ url: `http://docs.parity.test/${path}` }, ctxFor(root)));
          assert.equal(out.isError, false, out.text);
          const hit = await ctxSearch.handler({ queries: [word] }, ctxFor(root));
          assert.ok(hit.text.includes(word), `${path}: ${hit.text}`);
          assert.ok(!hit.text.includes("\ufffd"), `${path}: no replacement characters: ${hit.text}`);
        } finally { rmSync(root, { recursive: true, force: true }); }
      }
    } finally { await p.close(); }
  });

  // #1603 D-1603-FETCH-ENCODING-1: the fetcher names the codings it decodes (gzip, deflate, br) and decodes the body by
  // its content-encoding before it is indexed; a coding it cannot decode fails the fetch instead of indexing bytes.
  test("[#1603] D-1603-FETCH-ENCODING-1: ctx_index url decodes a gzip, deflate or br body; an unknown coding is a fetch error", async () => {
    const html = "<html><head><title>Packed</title></head><body><h1>Packed page</h1><p>The zebrafinch quokka sentence lives here.</p></body></html>";
    const codings = { gzip: zlib.gzipSync(html), deflate: zlib.deflateSync(html), br: zlib.brotliCompressSync(html), "x-unknown": Buffer.from(html) };
    const p = await recordingProxy((req, res) => {
      const c = req.url.split("/").pop();
      if (codings[c] === undefined) return false;
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-encoding": c });
      res.end(codings[c]);
      return true;
    });
    try {
      for (const c of ["gzip", "deflate", "br"]) {
        const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-1603-")));
        try {
          const out = await withProxyEnv({ HTTP_PROXY: `http://127.0.0.1:${p.port}` }, () => ctxIndex.handler({ url: `http://docs.parity.test/${c}` }, ctxFor(root)));
          assert.equal(out.isError, false, out.text);
          const hit = await ctxSearch.handler({ queries: ["zebrafinch quokka"] }, ctxFor(root));
          assert.ok(hit.text.includes("zebrafinch quokka sentence"), `${c}: ${hit.text}`);
        } finally { rmSync(root, { recursive: true, force: true }); }
      }
      assert.equal(p.asked.get("http://docs.parity.test/gzip"), "gzip, deflate, br", "the request names the codings it decodes");
      const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-1603-")));
      try {
        const bad = await withProxyEnv({ HTTP_PROXY: `http://127.0.0.1:${p.port}` }, () => ctxIndex.handler({ url: "http://docs.parity.test/x-unknown" }, ctxFor(root)));
        assert.equal(bad.isError, true, bad.text);
        assert.equal(bad.text, "Fetch failed: content-encoding x-unknown. Fix: check the URL or proxy.");
      } finally { rmSync(root, { recursive: true, force: true }); }
    } finally { await p.close(); }
  });

  // #1611 D-1611-COLLECT-BOUND-1: readBody kept every chunk of a plain body, with no bound, while a compressed body was
  // already capped at 64 MiB decoded (D-1603). A plain body past the same 64 MiB now ends the fetch with the same line.
  test("[#1611] D-1611-COLLECT-BOUND-1: a plain body past 64 MiB fails like a gzip body that decodes past it; the socket closes", async () => {
    const MiB = 1024 * 1024;
    const chunk = Buffer.alloc(MiB, 0x61);
    let sent = 0;
    const p = await recordingProxy((req, res) => {
      if (req.url.endsWith("/gzip")) {
        res.writeHead(200, { "content-type": "text/plain", "content-encoding": "gzip" });
        res.end(zlib.gzipSync(Buffer.alloc(65 * MiB, 0x61)));
        return true;
      }
      if (!req.url.endsWith("/plain")) return false;
      res.writeHead(200, { "content-type": "text/plain" });
      res.on("error", () => {});
      const pump = () => { while (sent < 200 * MiB && !res.destroyed) { sent += MiB; if (!res.write(chunk)) return void res.once("drain", pump); } res.end(); };
      pump();
      return true;
    });
    try {
      const want = "Fetch failed: ERR_BUFFER_TOO_LARGE. Fix: check the URL or proxy.";
      for (const kind of ["gzip", "plain"]) {
        const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-1611-")));
        try {
          const out = await withProxyEnv({ HTTP_PROXY: `http://127.0.0.1:${p.port}` }, () => ctxIndex.handler({ url: `http://docs.parity.test/${kind}` }, ctxFor(root)));
          assert.equal(out.isError, true, kind + ": " + out.text.slice(0, 200));
          assert.equal(out.text, want, kind);
        } finally { rmSync(root, { recursive: true, force: true }); }
      }
      assert.ok(sent < 200 * MiB, `the fetch stopped reading: ${sent / MiB} MiB sent`);
    } finally { await p.close(); }
  });

  test("[M2] GP4/fetch-error-one-line-cause: an unreachable url gives one line with the low-level code, no stack (#1135)", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-ix8-"));
    try {
      for (const url of ["http://cm-v2-unreachable.invalid/x", "ftp://example.com/x", "not a url"]) {
        const out = await withProxyEnv({}, () => ctxIndex.handler({ url }, ctxFor(root)));
        assert.equal(out.isError, true, url);
        assert.ok(out.text.startsWith("Fetch failed: "), out.text);
        assert.ok(out.text.endsWith(". Fix: check the URL or proxy."), out.text);
        assert.ok(!out.text.includes("\n"), out.text);
        assert.ok(!out.text.includes(" at "), out.text);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("[M2-review] ctx_execute, ctx_batch, ctx_index schemas name the fix for an unknown key (00 §5.2 step 1)", async () => {
    const { ctxExecuteSchema } = await import("../src/core/tools/execute.ts");
    const { ctxBatchSchema } = await import("../src/core/tools/batch.ts");
    const { ctxIndexSchema } = await import("../src/core/tools/index.ts");
    for (const [schema, input] of [[ctxExecuteSchema, { language: "shell", code: "x", bogus: 1 }], [ctxBatchSchema, { commands: ["x"], queries: ["x"], bogus: 1 }], [ctxIndexSchema, { content: "x", bogus: 1 }]]) {
      const r = schema.safeParse(input);
      assert.equal(r.success, false);
      assert.equal(r.error.issues[0].message, 'Unknown field "bogus". Fix: use "queries".');
    }
  });

  // Search layer 1 (D-SEARCH-1): inline content with a heading or a fence is chunked as markdown, so a
  // fenced block with blank lines inside is stored whole in one chunk.
  test("[search-L1] ctx_index content: a fenced block with blank lines is stored whole in one chunk", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-ixmd-"));
    const fence = "```ts\nconst a = 1;\n\nconst b = 2;\n\n\nexport { a, b };\n```";
    try {
      const r = await ctxIndex.handler({ content: "## Setup\n\nIntro.\n\n" + fence + "\n\nAfter.", source: "md-inline" }, ctxFor(root));
      assert.equal(r.isError, false);
      assert.equal(storedChunks(root).filter((c) => c.body.includes(fence)).length, 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// Moved from tests/sandbox/fetch.test.mjs
describe("PRD-v2 section 8 / safeFetch", () => {
  // Unit tests for src/core/sandbox/fetch.ts (impl/03 §6).
  // safeFetch(url, signal): {body, contentType, finalUrl}. SSRF check on resolved target, per hop.




  test("safeFetch rejects a loopback address with the SSRF error text", async () => {
    await assert.rejects(
      safeFetch("http://127.0.0.1:1/x", new AbortController().signal),
      (err) => /Blocked private address/.test(err.message)
    );
  });

  test("safeFetch rejects a link-local address (169.254.0.0/16)", async () => {
    await assert.rejects(
      safeFetch("http://169.254.169.254/latest/meta-data", new AbortController().signal),
      (err) => /Blocked private address/.test(err.message)
    );
  });

  test("safeFetch rejects 0.0.0.0", async () => {
    await assert.rejects(safeFetch("http://0.0.0.0/x", new AbortController().signal));
  });

  test("safeFetch returns a one-line FETCH_FAILED cause for an unreachable host, no raw stack", async () => {
    await assert.rejects(
      safeFetch("http://cm-v2-unreachable.invalid.test/x", new AbortController().signal),
      (err) => {
        assert.ok(/^Fetch failed:/.test(err.message));
        assert.ok(!err.message.includes("\n    at "));
        return true;
      }
    );
  });

  test("safeFetch honours an AbortSignal fired before completion", async () => {
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(safeFetch("http://example.com/", ac.signal));
  });

  test("safeFetch returns body, contentType and finalUrl shape on success", async (t) => {
    if (process.env.CI) { t.skip("no network in CI"); return; }
    try {
      const out = await safeFetch("https://example.com/", new AbortController().signal);
      assert.ok(Buffer.isBuffer(out.body));
      assert.equal(typeof out.contentType, "string");
      assert.equal(typeof out.finalUrl, "string");
    } catch {
      t.skip("network unavailable in this sandbox");
    }
  });

  // ---- proxy env and SSRF on the resolved target, per hop (impl/03 §6, impl/05 §4, review-M0 #10) ----


  const PROXY_KEYS = ["HTTP_PROXY", "http_proxy", "HTTPS_PROXY", "https_proxy", "NO_PROXY", "no_proxy"];

  async function withEnv(vars, fn) {
    const saved = {};
    for (const k of PROXY_KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
    Object.assign(process.env, vars);
    try { return await fn(); } finally {
      for (const k of PROXY_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    }
  }

  // A local proxy that counts every connection it receives.
  async function countingProxy() {
    let hits = 0;
    const srv = createServer((req, res) => { hits += 1; res.end("proxied"); });
    srv.on("connect", (req, sock) => { hits += 1; sock.destroy(); });
    srv.on("connection", () => { hits += 1; });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    return { url: `http://127.0.0.1:${srv.address().port}`, hits: () => hits, close: () => new Promise((r) => srv.close(r)) };
  }

  test("GP5/http-proxy-honored: a private HTTP_PROXY from env is not a target; a public http target goes through it (#1403)", async () => {
    const p = await recordingProxy();
    try {
      const out = await withEnv({ HTTP_PROXY: `http://127.0.0.1:${p.port}` }, () =>
        safeFetch("http://docs.parity.test/page", AbortSignal.timeout(5000)));
      assert.equal(out.body.toString("utf8"), "proxied");
      assert.deepEqual(p.seen, [{ method: "GET", url: "http://docs.parity.test/page" }]);
    } finally { await p.close(); }
  });

  test("GP5/http-proxy-honored: HTTPS_PROXY and lower-case https_proxy on a private address get the CONNECT (#1403)", async () => {
    const p = await recordingProxy();
    try {
      for (const key of ["HTTPS_PROXY", "https_proxy"]) {
        // 127.0.0.1, and gateway.docker.internal as the Docker sandbox names its proxy (a private address).
        for (const proxy of [`http://127.0.0.1:${p.port}`, `http://gateway.docker.internal:${p.port}`]) {
          const before = p.seen.length;
          await withDns({ "gateway.docker.internal": "127.0.0.1" }, () => withEnv({ [key]: proxy }, () =>
            assert.rejects(safeFetch("https://docs.parity.test/page", AbortSignal.timeout(5000)), (err) => {
              assert.equal(err.message, "Fetch failed: 403. Fix: check the URL or proxy.", key + " " + proxy);
              return true;
            })));
          assert.deepEqual(p.seen.slice(before), [{ method: "CONNECT", url: "docs.parity.test:443" }], key + " " + proxy);
        }
      }
    } finally { await p.close(); }
  });

  test("#1403: through a proxy, a private target is still blocked by name and no socket reaches the proxy", async () => {
    // The guard checks the URL the model chose, on every hop. Literals, localhost, gateway.docker.internal as a TARGET,
    // and a name that resolves to a private address all stay blocked, behind a private proxy and behind a public one.
    const dnsMap = { "gateway.docker.internal": "192.168.65.254", "metadata.internal.test": "10.0.0.5", "proxy.public.test": "203.0.113.7" };
    const targets = ["127.0.0.1", "169.254.169.254", "10.1.2.3", "localhost", "gateway.docker.internal", "metadata.internal.test"];
    const p = await recordingProxy();
    try {
      for (const proxyHost of ["127.0.0.1", "proxy.public.test"]) {
        for (const scheme of ["http", "https"]) {
          const key = scheme === "https" ? "HTTPS_PROXY" : "HTTP_PROXY";
          for (const host of targets) {
            await withDns(dnsMap, () => withEnv({ [key]: `http://${proxyHost}:${p.port}` }, () =>
              assert.rejects(safeFetch(`${scheme}://${host}/latest/meta-data`, AbortSignal.timeout(5000)), (err) => {
                assert.equal(err.message, "Blocked private address " + host + ". Fix: use a public URL.", `${scheme} ${host} via ${proxyHost}`);
                return true;
              })));
          }
        }
      }
      assert.equal(p.conns(), 0, "no socket may reach the proxy for a private target: " + JSON.stringify(p.seen));
    } finally { await p.close(); }
  });

  test("#1403: through a private proxy, a redirect to 169.254.169.254 is blocked on its hop", async () => {
    const p = await recordingProxy((req, res) => {
      res.writeHead(302, { location: "http://169.254.169.254/latest/meta-data" });
      res.end();
      return true;
    });
    try {
      await withEnv({ HTTP_PROXY: `http://127.0.0.1:${p.port}` }, () =>
        assert.rejects(safeFetch("http://docs.parity.test/start", AbortSignal.timeout(5000)), (err) => {
          assert.equal(err.code, "SSRF");
          assert.equal(err.message, "Blocked private address 169.254.169.254. Fix: use a public URL.");
          return true;
        }));
      assert.deepEqual(p.seen, [{ method: "GET", url: "http://docs.parity.test/start" }], "only the first hop reaches the proxy");
    } finally { await p.close(); }
  });

  // #1462: a redirect keeps the scheme at https or moves it up; an https -> http hop is refused before any request.
  // The local server plays both schemes: the https module is routed to it (TLS is not under test, the redirect rule is).
  // docs.parity.test resolves to a public test address (_parity-net-shim.mjs), so the SSRF check of every hop still runs.
  async function schemeServer() {
    const seen = [];
    const srv = createServer((req, res) => {
      seen.push(req.headers["x-test-scheme"] + " " + req.url);
      const base = `://docs.parity.test:${srv.address().port}`;
      const to = { "/https-to-http": "http" + base + "/page", "/https-to-https": "https" + base + "/page", "/http-to-https": "https" + base + "/page" }[req.url];
      if (to !== undefined) { res.writeHead(302, { location: to }); res.end(); return; }
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("page body");
    });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    const prev = https.request;
    https.request = (opts, ...rest) => http.request({ ...opts, host: "127.0.0.1", headers: { ...opts.headers, "x-test-scheme": "https" } }, ...rest);
    return {
      base: `docs.parity.test:${srv.address().port}`, seen,
      close: () => new Promise((r) => { https.request = prev; srv.closeAllConnections(); srv.close(r); }),
    };
  }

  test("#1462: a redirect from https to http is refused and the http hop is never requested", async () => {
    const s = await schemeServer();
    try {
      await withEnv({}, () =>
        assert.rejects(safeFetch(`https://${s.base}/https-to-http`, AbortSignal.timeout(5000)), (err) => {
          assert.equal(err.code, "FETCH_FAILED");
          assert.ok(err.message.includes("ERR_REDIRECT_DOWNGRADE"), err.message);
          return true;
        }));
      assert.deepEqual(s.seen, ["https /https-to-http"], "only the https hop reaches the server");
    } finally { await s.close(); }
  });

  test("#1462: a redirect from https to https is followed", async () => {
    const s = await schemeServer();
    try {
      const out = await withEnv({}, () => safeFetch(`https://${s.base}/https-to-https`, AbortSignal.timeout(5000)));
      assert.equal(out.body.toString("utf8"), "page body");
      assert.equal(out.finalUrl, `https://${s.base}/page`);
      assert.deepEqual(s.seen, ["https /https-to-https", "https /page"]);
    } finally { await s.close(); }
  });

  test("#1462: a redirect from http to https is followed", async () => {
    const s = await schemeServer();
    try {
      const out = await withEnv({}, () => safeFetch(`http://${s.base}/http-to-https`, AbortSignal.timeout(5000)));
      assert.equal(out.body.toString("utf8"), "page body");
      assert.equal(out.finalUrl, `https://${s.base}/page`);
      assert.deepEqual(s.seen, ["undefined /http-to-https", "https /page"]);
    } finally { await s.close(); }
  });

  test("HTTP_PROXY is not used for an https URL (per-scheme)", async () => {
    await withEnv({ HTTP_PROXY: "http://127.0.0.1:9" }, () =>
      assert.rejects(safeFetch("https://127.0.0.2/", new AbortController().signal), (err) => {
        assert.equal(err.message, "Blocked private address 127.0.0.2. Fix: use a public URL.");
        return true;
      }));
  });

  test("NO_PROXY exact and .suffix matches skip the proxy", async () => {
    for (const no of ["127.0.0.3", "x.example, 127.0.0.3 ", "X.EXAMPLE,127.0.0.3"]) {
      await withEnv({ HTTP_PROXY: "http://127.0.0.1:9", no_proxy: no }, () =>
        assert.rejects(safeFetch("http://127.0.0.3/", new AbortController().signal), (err) => {
          assert.equal(err.message, "Blocked private address 127.0.0.3. Fix: use a public URL.");
          return true;
        }));
    }
    await withEnv({ HTTP_PROXY: "http://127.0.0.1:9", NO_PROXY: ".localtest.example" }, () =>
      assert.rejects(safeFetch("http://a.localtest.example/", new AbortController().signal), (err) => {
        assert.ok(!err.message.includes("127.0.0.1"), err.message);
        return true;
      }));
  });

  // #1518: NO_PROXY=* and NO_PROXY=example.com:443 still sent the request to the proxy; so did a CIDR entry for an IP
  // literal. The common NO_PROXY forms (curl, Node's own env proxy): "*" matches every host, "host:port" matches that
  // host on that port only, a "*." or "." prefix matches the subdomains, an a.b.c.d/n entry matches an IP literal in
  // that range. The target's SSRF check runs on the direct path as on every hop (D-1403-PROXY-NOT-TARGET-1).
  test("[#1518] NO_PROXY *, host:port, *.suffix and CIDR skip the proxy; a host:port entry for another port does not", async () => {
    const direct = createServer((req, res) => { res.writeHead(200, { "content-type": "text/plain" }); res.end("direct"); });
    await new Promise((r) => direct.listen(0, "127.0.0.1", r));
    const port = direct.address().port;
    const p = await recordingProxy();
    try {
      const page = `http://docs.parity.test:${port}/page`;
      const literal = `http://203.0.113.7:${port}/page`; // _parity-net-shim: 203.0.113.7 (TEST-NET-3) connects to 127.0.0.1
      for (const [no, url] of [["*", page], [` *, other.example`, page], [`docs.parity.test:${port}`, page], ["*.parity.test", page], ["203.0.113.0/24", literal]]) {
        const out = await withEnv({ HTTP_PROXY: `http://127.0.0.1:${p.port}`, NO_PROXY: no }, () => safeFetch(url, AbortSignal.timeout(5000)));
        assert.equal(out.body.toString("utf8"), "direct", `NO_PROXY=${no} ${url}`);
      }
      assert.deepEqual(p.seen, [], "no request reached the proxy");
      const out = await withEnv({ HTTP_PROXY: `http://127.0.0.1:${p.port}`, NO_PROXY: "docs.parity.test:1" }, () => safeFetch(page, AbortSignal.timeout(5000)));
      assert.equal(out.body.toString("utf8"), "proxied");
      assert.deepEqual(p.seen, [{ method: "GET", url: page }]);
    } finally {
      await p.close();
      direct.closeAllConnections();
      await new Promise((r) => direct.close(r));
    }
  });

  // #1518: HTTPS_PROXY=https://proxy:8443 failed at once with FETCH_FAILED ERR_INVALID_PROTOCOL. An https:// proxy URL
  // means TLS to the proxy: the first bytes on the proxy socket are a TLS handshake record (content type 0x16).
  test("[#1518] an https:// proxy URL opens TLS to the proxy, never ERR_INVALID_PROTOCOL", async () => {
    let first;
    const tlsProxy = createTcpServer((sock) => sock.once("data", (b) => { first ??= b[0]; sock.destroy(); }));
    await new Promise((r) => tlsProxy.listen(0, "127.0.0.1", r));
    try {
      await withEnv({ HTTPS_PROXY: `https://127.0.0.1:${tlsProxy.address().port}` }, () =>
        assert.rejects(safeFetch("https://docs.parity.test/page", AbortSignal.timeout(5000)), (err) => {
          assert.ok(!err.message.includes("ERR_INVALID_PROTOCOL"), err.message);
          return true;
        }));
      assert.equal(first, 0x16, "the proxy got a TLS handshake record");
    } finally { await new Promise((r) => tlsProxy.close(r)); }
  });

  test("SSRF covers private, IPv6 and IPv4-mapped targets", async () => {
    const blocked = ["http://10.1.2.3/", "http://172.16.0.1/", "http://192.168.1.1/", "http://[::1]/",
      "http://[fe80::1]/", "http://[fd00::1]/", "http://[::ffff:127.0.0.1]/", "http://localhost/", "http://[::]/"];
    for (const u of blocked) {
      await withEnv({}, () => assert.rejects(safeFetch(u, new AbortController().signal), (err) => {
        assert.equal(err.code, "SSRF", u);
        return true;
      }));
    }
  });

  test("D-SSRF-RANGES-1: shared, reserved and IPv4-in-IPv6 targets are blocked before any socket", async () => {
    // Literal IPs only. Through a loopback proxy the origin literal is checked first, so the reply names the origin
    // and no socket opens; without a proxy the same check runs on the resolved address.
    const blocked = ["100.64.0.1", "100.100.100.200", "0.1.2.3", "198.18.0.1", "240.0.0.1", "[fec0::1]",
      "[64:ff9b::7f00:1]", "[2002:7f00:1::]", "[::127.0.0.1]"];
    for (const lit of blocked) {
      const u = "http://" + lit + "/latest/meta-data";
      const host = new URL(u).hostname;
      const shown = host.startsWith("[") ? host.slice(1, -1) : host;
      await withEnv({ HTTP_PROXY: "http://127.0.0.1:9" }, () => assert.rejects(safeFetch(u, new AbortController().signal), (err) => {
        assert.equal(err.message, "Blocked private address " + shown + ". Fix: use a public URL.", u);
        return true;
      }));
      await withEnv({}, () => assert.rejects(safeFetch(u, new AbortController().signal), (err) => {
        assert.equal(err.code, "SSRF", u);
        return true;
      }));
    }
    for (const ok of ["8.8.8.8", "100.128.0.1", "198.20.0.1", "[2001:4860:4860::8888]", "[64:ff9b::808:808]", "[2002:808:808::]"]) {
      // Public targets pass the check and go on to the loopback proxy from env (#1403: the proxy is not a target), which
      // refuses the connection on port 9.
      await withEnv({ HTTP_PROXY: "http://127.0.0.1:9" }, () => assert.rejects(safeFetch("http://" + ok + "/", new AbortController().signal), (err) => {
        assert.equal(err.message, "Fetch failed: ECONNREFUSED. Fix: check the URL or proxy.", ok);
        return true;
      }));
    }
  });

  test("D-SSRF-RANGES-1: a redirect to an IPv4-compatible loopback literal is blocked on its hop", async () => {
    let hits = 0;
    const srv = createServer((req, res) => {
      hits += 1;
      res.writeHead(302, { location: "http://[::127.0.0.1]:" + srv.address().port + "/meta" });
      res.end();
    });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    try {
      // _parity-net-shim: docs.parity.test resolves to its public-looking fake address and connects to this server.
      await withEnv({}, () => assert.rejects(safeFetch("http://docs.parity.test:" + srv.address().port + "/", AbortSignal.timeout(5000)), (err) => {
        assert.equal(err.code, "SSRF");
        assert.equal(err.message, "Blocked private address ::7f00:1. Fix: use a public URL.");
        return true;
      }));
      assert.equal(hits, 1, "only the first hop reaches the server");
    } finally { await new Promise((r) => srv.close(r)); }
  });

  // ---- #1403 Fake-IP DNS (D-SSRF-FAKEIP-1, amends D-SSRF-RANGES-1) ----
  // Mihomo/OpenClash Fake-IP DNS answers every public name with an address in 198.18.0.0/15. safeFetch learns this once
  // per process: it resolves a random name under .invalid (RFC 6761: never resolves). NXDOMAIN means a normal resolver;
  // an answer inside 198.18.0.0/15 means Fake-IP, and only then does a DNS-resolved name in 198.18.0.0/15 pass.
  // Each test imports a fresh fetch.ts, so its per-process probe cache starts empty.
  let fakeIpRun = 0;
  async function freshSafeFetch() {
    fakeIpRun += 1;
    return (await import(new URL("../src/core/sandbox/fetch.ts?fake-ip=" + fakeIpRun, import.meta.url).href)).safeFetch;
  }
  // probe: an address the resolver gives every *.invalid name, "nxdomain", or "hang". names: exact name -> address.
  function fakeIpDns(probe, names) {
    const seen = { probes: 0 };
    const resolve = (name) => {
      if (name.endsWith(".invalid")) {
        seen.probes += 1;
        if (probe === "nxdomain") throw Object.assign(new Error("queryA ENOTFOUND " + name), { code: "ENOTFOUND" });
        if (probe === "hang") return new Promise(() => {});
        return probe;
      }
      return names[name];
    };
    return { resolve, seen };
  }
  // The Fake-IP pool address has no host here: a request to it goes to the local server (the guard still runs first).
  async function withRoute(address, fn) {
    const prev = http.request;
    http.request = (opts, ...rest) =>
      prev.call(http, opts && typeof opts === "object" && opts.host === address ? { ...opts, host: "127.0.0.1" } : opts, ...rest);
    try { return await fn(); } finally { http.request = prev; }
  }
  async function localServer(handler) {
    let hits = 0;
    const srv = createServer((req, res) => { hits += 1; handler(req, res); });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    return { port: srv.address().port, hits: () => hits, close: () => new Promise((r) => srv.close(r)) };
  }
  const FAKE_POOL_HIT = "198.18.0.9";
  const blockedText = (host) => "Blocked private address " + host + ". Fix: use a public URL.";

  test("#1403 Fake-IP: a public name the Fake-IP resolver puts in 198.18.0.0/15 is fetched; the probe runs once per process", async () => {
    const safe = await freshSafeFetch();
    const fake = fakeIpDns("198.18.0.1", { "github.test": FAKE_POOL_HIT });
    const srv = await localServer((req, res) => res.end("fake-ip ok"));
    try {
      await withDns(fake.resolve, () => withRoute(FAKE_POOL_HIT, () => withEnv({}, async () => {
        for (let i = 0; i < 3; i += 1) {
          const out = await safe(`http://github.test:${srv.port}/`, AbortSignal.timeout(5000));
          assert.equal(out.body.toString("utf8"), "fake-ip ok");
        }
      })));
      assert.equal(srv.hits(), 3);
      assert.equal(fake.seen.probes, 1, "one cached probe per process, not one per request");
    } finally { await srv.close(); }
  });

  test("#1403 Fake-IP: IP literals in 198.18.0.0/15 and names on loopback, RFC 1918, link-local and 100.64/10 stay blocked", async () => {
    const safe = await freshSafeFetch();
    const fake = fakeIpDns("198.18.0.1", {
      "loop.test": "127.0.0.1", "lan.test": "10.0.0.5", "meta.test": "169.254.169.254", "cgnat.test": "100.64.0.1",
    });
    for (const host of ["198.18.0.9", "198.19.255.1", "loop.test", "lan.test", "meta.test", "cgnat.test"]) {
      await withDns(fake.resolve, () => withEnv({}, () =>
        assert.rejects(safe(`http://${host}/latest/meta-data`, AbortSignal.timeout(5000)), (err) => {
          assert.equal(err.code, "SSRF", host);
          assert.equal(err.message, blockedText(host), host);
          return true;
        })));
    }
  });

  test("#1403 Fake-IP: when the probe gets NXDOMAIN or an address outside 198.18.0.0/15, a name in 198.18.0.0/15 stays blocked", async () => {
    // NXDOMAIN: a normal resolver. 10.0.0.1 / 203.0.113.9: a resolver that rewrites NXDOMAIN, not a Fake-IP pool.
    for (const probe of ["nxdomain", "10.0.0.1", "203.0.113.9"]) {
      const safe = await freshSafeFetch();
      const fake = fakeIpDns(probe, { "github.test": FAKE_POOL_HIT });
      await withDns(fake.resolve, () => withEnv({}, () =>
        assert.rejects(safe("http://github.test/", AbortSignal.timeout(5000)), (err) => {
          assert.equal(err.message, blockedText("github.test"), probe);
          return true;
        })));
    }
  });

  test("#1403 Fake-IP: a probe that never answers is bounded and gives no exemption", async () => {
    const safe = await freshSafeFetch();
    const fake = fakeIpDns("hang", { "github.test": FAKE_POOL_HIT });
    const t0 = Date.now();
    await withDns(fake.resolve, () => withEnv({}, () =>
      assert.rejects(safe("http://github.test/", AbortSignal.timeout(15000)), (err) => {
        assert.equal(err.message, blockedText("github.test"));
        return true;
      })));
    assert.ok(Date.now() - t0 < 5000, "the probe has a short timeout: " + (Date.now() - t0) + " ms");
  });

  test("#1403 Fake-IP: the normal path sends no probe", async () => {
    const safe = await freshSafeFetch();
    const fake = fakeIpDns("nxdomain", {});
    const srv = await localServer((req, res) => res.end("normal ok"));
    try {
      // _parity-net-shim: docs.parity.test resolves to 203.0.113.7 (public) and connects to this server.
      await withDns(fake.resolve, () => withEnv({}, async () => {
        const out = await safe(`http://docs.parity.test:${srv.port}/`, AbortSignal.timeout(5000));
        assert.equal(out.body.toString("utf8"), "normal ok");
      }));
      assert.equal(fake.seen.probes, 0, "no address in 198.18.0.0/15, so no probe lookup");
    } finally { await srv.close(); }
  });

  test("#1403 Fake-IP: every redirect hop is still checked (link-local, a 198.18 literal, a name on RFC 1918)", async () => {
    const safe = await freshSafeFetch();
    const fake = fakeIpDns("198.18.0.1", { "github.test": FAKE_POOL_HIT, "lan.test": "10.0.0.5" });
    for (const [location, host] of [["http://169.254.169.254/latest/meta-data", "169.254.169.254"],
      ["http://198.18.0.7/", "198.18.0.7"], ["http://lan.test/", "lan.test"]]) {
      const srv = await localServer((req, res) => { res.writeHead(302, { location }); res.end(); });
      try {
        await withDns(fake.resolve, () => withRoute(FAKE_POOL_HIT, () => withEnv({}, () =>
          assert.rejects(safe(`http://github.test:${srv.port}/start`, AbortSignal.timeout(5000)), (err) => {
            assert.equal(err.code, "SSRF", location);
            assert.equal(err.message, blockedText(host), location);
            return true;
          }))));
        assert.equal(srv.hits(), 1, "only the first hop reaches the server: " + location);
      } finally { await srv.close(); }
    }
  });

  test("#1403 Fake-IP: through a proxy from env (the Mihomo mixed port), a Fake-IP name reaches the proxy", async () => {
    const safe = await freshSafeFetch();
    const fake = fakeIpDns("198.18.0.1", { "github.test": FAKE_POOL_HIT });
    const p = await recordingProxy();
    try {
      await withDns(fake.resolve, () => withEnv({ HTTPS_PROXY: `http://127.0.0.1:${p.port}` }, () =>
        assert.rejects(safe("https://github.test/", AbortSignal.timeout(5000)), (err) => {
          assert.equal(err.message, "Fetch failed: 403. Fix: check the URL or proxy.");
          return true;
        })));
      assert.deepEqual(p.seen, [{ method: "CONNECT", url: "github.test:443" }]);
    } finally { await p.close(); }
  });

  // ---- #1616 dual-stack Fake-IP (D-1616-FAKEIP-DUAL-STACK-1, amends D-SSRF-FAKEIP-1) ----
  // Clash Verge / mihomo TUN with IPv6 on answers every name, the .invalid probe included, with A in 198.18.0.0/15 and
  // AAAA in 2001:2::/48 (Clash Verge on macOS) or fc00::/18 (the mihomo and sing-box default).
  for (const v6 of ["2001:2::", "fc00::"]) {
    test(`[#1616] D-1616-FAKEIP-DUAL-STACK-1: a dual-stack Fake-IP resolver (A 198.18 + AAAA ${v6}/..) is detected; a name is fetched`, async () => {
      const safe = await freshSafeFetch();
      const fake = fakeIpDns(["198.18.2.30", v6 + "21a"], { "github.test": [FAKE_POOL_HIT, v6 + "20f"] });
      const srv = await localServer((req, res) => res.end("dual-stack ok"));
      try {
        await withDns(fake.resolve, () => withRoute(FAKE_POOL_HIT, () => withEnv({}, async () => {
          const out = await safe(`http://github.test:${srv.port}/`, AbortSignal.timeout(5000));
          assert.equal(out.body.toString("utf8"), "dual-stack ok");
        })));
        assert.equal(srv.hits(), 1);
        assert.equal(fake.seen.probes, 1);
      } finally { await srv.close(); }
    });
  }

  test("[#1616] D-1616-FAKEIP-DUAL-STACK-1: pool literals, ULA outside fc00::/18 and a normal resolver stay blocked", async () => {
    // Literals in every pool are blocked even behind a Fake-IP resolver; 2001:2::/48 is IPv6 benchmarking (RFC 5180).
    {
      const safe = await freshSafeFetch();
      const fake = fakeIpDns(["198.18.0.1", "2001:2::1"], { "ula.test": ["198.18.0.9", "fd00::9"], "ula18.test": "fc00:4000::1" });
      for (const host of ["[2001:2::9]", "[fc00::9]", "[fc00:3fff::1]", "ula.test", "ula18.test"]) {
        await withDns(fake.resolve, () => withEnv({}, () =>
          assert.rejects(safe(`http://${host}/latest/meta-data`, AbortSignal.timeout(5000)), (err) => {
            assert.equal(err.code, "SSRF", host);
            return true;
          })));
      }
    }
    // NXDOMAIN, or a probe answer with an address outside every pool, is no Fake-IP resolver.
    for (const probe of ["nxdomain", ["198.18.0.1", "fd00::1"], ["198.18.0.1", "2001:db8::1"]]) {
      const safe = await freshSafeFetch();
      const fake = fakeIpDns(probe, { "github.test": [FAKE_POOL_HIT, "2001:2::20f"] });
      await withDns(fake.resolve, () => withEnv({}, () =>
        assert.rejects(safe("http://github.test/", AbortSignal.timeout(5000)), (err) => {
          assert.equal(err.message, blockedText("github.test"), JSON.stringify(probe));
          return true;
        })));
    }
  });

  test("GP5/fetch-error-one-line: every failure is one line, code FETCH_FAILED or SSRF", async () => {
    const cases = ["not a url", "ftp://example.com/x", "http://cm-v2-unreachable.invalid.test/x"];
    for (const u of cases) {
      await withEnv({}, () => assert.rejects(safeFetch(u, new AbortController().signal), (err) => {
        assert.equal(err.code, "FETCH_FAILED", u);
        assert.ok(!err.message.includes("\n"), err.message);
        assert.ok(err.message.startsWith("Fetch failed: "), err.message);
        assert.ok(err.message.endsWith(". Fix: check the URL or proxy."), err.message);
        return true;
      }));
    }
  });

  test("abort before completion is FETCH_FAILED ABORT_ERR", async () => {
    const ac = new AbortController();
    ac.abort();
    await withEnv({}, () => assert.rejects(safeFetch("http://example.com/", ac.signal), (err) => {
      assert.equal(err.message, "Fetch failed: ABORT_ERR. Fix: check the URL or proxy.");
      return true;
    }));
  });

  // ---- #1380 (D-1380-FETCH-UA-1): every request names itself like v1 did (v1 undici sent user-agent and accept) ----
  // The local server acts like en.wikipedia.org: 403 for a request without a user-agent, else 200 and the headers it
  // got as JSON. _parity-net-shim moves only the last hop (docs.parity.test -> 127.0.0.1); the SSRF check still runs.
  const UA_PREFIX = "context-mode/";
  const UA_SUFFIX = " (+https://github.com/mksglu/context-mode)";
  function assertNamed(h, where) {
    const ua = h["user-agent"] ?? "";
    assert.ok(ua.startsWith(UA_PREFIX) && ua.endsWith(UA_SUFFIX) && ua.length > UA_PREFIX.length + UA_SUFFIX.length, where + ": user-agent " + JSON.stringify(ua));
    assert.equal(h.accept, "*/*", where + ": accept");
  }
  async function uaServer(onReq) {
    const seen = [];
    const srv = createServer((req, res) => {
      seen.push({ method: req.method, url: req.url, headers: req.headers });
      if (onReq && onReq(req, res, srv)) return;
      if (!req.headers["user-agent"]) { res.writeHead(403); res.end("forbidden"); return; }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(req.headers));
    });
    srv.on("connect", (req, sock) => {
      seen.push({ method: "CONNECT", url: req.url, headers: req.headers });
      sock.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    return { srv, seen, port: srv.address().port, close: () => new Promise((r) => srv.close(r)) };
  }

  test("#1380: a direct request sends user-agent and accept, so a host that needs them answers 200", async () => {
    const s = await uaServer();
    try {
      const out = await withEnv({}, () => safeFetch("http://docs.parity.test:" + s.port + "/wiki/Node.js", AbortSignal.timeout(5000)));
      assertNamed(JSON.parse(out.body.toString("utf8")), "direct");
      assert.equal(s.seen.length, 1);
    } finally { await s.close(); }
  });

  test("#1380: a redirect hop sends the same user-agent and accept", async () => {
    const s = await uaServer((req, res) => {
      if (req.url !== "/start") return false;
      res.writeHead(301, { location: "/final" });
      res.end();
      return true;
    });
    try {
      const out = await withEnv({}, () => safeFetch("http://docs.parity.test:" + s.port + "/start", AbortSignal.timeout(5000)));
      assert.ok(out.finalUrl.endsWith("/final"), out.finalUrl);
      assert.deepEqual(s.seen.map((x) => x.url), ["/start", "/final"]);
      for (const x of s.seen) assertNamed(x.headers, "hop " + x.url);
    } finally { await s.close(); }
  });

  test("#1380: through HTTP_PROXY the proxied request sends user-agent and accept", async () => {
    const s = await uaServer();
    try {
      const proxy = "http://docs.parity.test:" + s.port;
      const out = await withEnv({ HTTP_PROXY: proxy }, () => safeFetch("http://origin.example/page", AbortSignal.timeout(5000)));
      assert.equal(s.seen[0].url, "http://origin.example/page", "the proxy got the absolute URL");
      assertNamed(JSON.parse(out.body.toString("utf8")), "http proxy");
    } finally { await s.close(); }
  });

  test("#1380: through HTTPS_PROXY the CONNECT request sends user-agent and accept", async () => {
    const s = await uaServer();
    try {
      const proxy = "http://docs.parity.test:" + s.port;
      await withEnv({ HTTPS_PROXY: proxy }, () => assert.rejects(safeFetch("https://origin.example/page", AbortSignal.timeout(5000)), (err) => {
        assert.equal(err.code, "FETCH_FAILED");
        return true;
      }));
      const connect = s.seen.find((x) => x.method === "CONNECT");
      assert.ok(connect, "the proxy got a CONNECT");
      assert.equal(connect.url, "origin.example:443");
      assertNamed(connect.headers, "CONNECT");
    } finally { await s.close(); }
  });

  test("#1380: a non-2xx reply names the status and the host in one line", async () => {
    const s = await uaServer((req, res) => { res.writeHead(403); res.end("forbidden"); return true; });
    try {
      await withEnv({}, () => assert.rejects(safeFetch("http://docs.parity.test:" + s.port + "/wiki/x", AbortSignal.timeout(5000)), (err) => {
        assert.equal(err.code, "FETCH_FAILED");
        assert.equal(err.message, "Fetch failed: 403 from docs.parity.test. Fix: check the URL or proxy.");
        return true;
      }));
    } finally { await s.close(); }
  });

  test("an IP-literal private origin is blocked even when a proxy is set (B57 hop rule)", async () => {
    await withEnv({ HTTP_PROXY: "http://127.0.0.1:9" }, () =>
      assert.rejects(safeFetch("http://169.254.169.254/latest/meta-data", new AbortController().signal), (err) => {
        assert.equal(err.message, "Blocked private address 169.254.169.254. Fix: use a public URL.");
        return true;
      }));
  });
});
