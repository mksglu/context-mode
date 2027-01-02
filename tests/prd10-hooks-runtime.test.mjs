// PRD-v2 section 10, GP3, GP6, GP7: the hook process. stdin, entry, dispatch, replace and saving, compaction delivery,
// decisions, errors, throttle and tool names. One file per area (docs/architecture/TEST-LAYOUT.md); a describe per ADR/PRD section.
import { test, before, after, describe } from "node:test";
import { CONC } from "./_lib/concurrency.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync, readdirSync, existsSync, readFileSync, realpathSync, statSync, symlinkSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import path, { dirname, join, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { handleHook } from "../src/core/hooks/dispatch.ts";
import { withStatus } from "../src/core/hooks/run-status.ts";
import { JOB_RUNNING_LINE, SHORT_HANDLE_LINES } from "../src/core/contracts/constants.ts";
import { ctxSearch } from "../src/core/tools/search.ts";
import { ctxStats } from "../src/core/tools/stats.ts";
import { ctxResume } from "../src/core/tools/resume.ts";
import { chunkText } from "../src/core/index/chunk.ts";
import { buildUnits } from "../src/core/index/units.ts";
import { getAdapter, ADAPTERS, hasRecall, hasReplace } from "../src/adapters/table.ts";
import { DB_REWRITE_SUFFIX, SEARCH_TWIN_LINE, PERSISTED_FILE_LINE, SEARCH_WRAPPER_FILE, COMPACT_POINTER_LINE, OUTPUT_CAP, REPLACE_TRIGGER_BYTES, REPLACE_RETURN_BYTES, REPLACE_CHUNK_BYTES, SYNC_INDEX_MAX_BYTES, PENDING_COMPACT_META_PREFIX, COMPACTED_META_PREFIX, DECISION_OPTION_KEY, DECISION_SOURCE, RECALL_BUDGET_BYTES, RECALL_CLOSE_TAG, RECALL_OPEN_TAG, RECALL_RANK_MARGIN_MS, RECALL_RANK_START_MS, STATE_BUDGET, HOOK_BUSY_MS, HOOK_TIMEOUT_MS, DB_TIMEOUT_MS, SPOOL_CLAIM_STALE_MS, SPOOL_DONE_META_PREFIX, SPOOL_DRAIN_MS, SPOOL_PIECE_BYTES, D5_LAST_HOOK_ERROR, MCP_HINT_EVERY, PARSE_ERROR_DENY_LINE, POLICY_UNREADABLE_LINE, REPLACE_HANDLE_LINE, REPLACE_READ_LINE, REQUIRE_SECURITY_ENV, TOOL_ORDER, prefixToolNames } from "../src/core/contracts/constants.ts";
import { answerDecisions, askOptionLabels, listOptionLabels, optionEchoDecision } from "../src/core/hooks/decision.ts";
import { decode } from "../src/adapters/claude-code.ts";
import { openDb, closeDb, withWrite, metaGet } from "../src/core/store/db.ts";
import { readSessionEvents } from "../src/core/journal/read.ts";
import { appendDetached } from "../src/core/hooks/detached.ts";
import { lastHookError, logHookError, hookLogPath } from "../src/core/hooks/fallback.ts";
import { encode } from "../src/adapters/kiro.ts";
import { generateManifests } from "../build/manifests.ts";
import { resolveProject } from "../src/core/project/resolve.ts";
import { decide } from "../src/core/policy/decide.ts";
import { decode as copilotDecode } from "../src/adapters/copilot-cli.ts";
import { READ_DENY_MESSAGE } from "../src/core/policy/read-deny.ts";
import { pathToFileURL } from "node:url";
import { shouldHint } from "../src/core/hooks/throttle.ts";
import { renderState } from "../src/core/compaction/render.ts";
import { recallLine } from "../src/core/compaction/recall.ts";

// serial: sets process.env.HOME in before(); process.env is shared by every test in the file
describe("PRD-v2 section 10: dispatch, replace and handle line (GP3, GP6)", () => {
  // Unit tests for src/core/hooks/dispatch.ts (impl/09 §4, ADR-0009 §1 and §6, ADR-0016, DECISIONS-r9 F1;
  // DEVIATIONS D-M3-arch-2, D-M3-arch-3, D-M3-H2-*). handleHook(agent, raw, env) never throws.
  // D-M3-F-9: a hook or detached write keeps its DB handle open by design (A21), and Windows cannot delete
  // an open file, so temp cleanup there is best-effort. The assertions above it are unchanged.
  // D-HL-NAMES-1: hook texts name tools as claude-code calls them (its toolNamePrefix + ctx_*).
  const CCP = getAdapter("claude-code").toolNamePrefix;

  function rmTemp(dir) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch (err) {
      if (process.platform !== "win32" || err.code !== "EPERM") throw err;
    }
  }

  let root;
  let repo;
  let oldHome;
  let env;

  before(() => {
    root = mkdtempSync(join(tmpdir(), "cm-dispatch-"));
    repo = join(root, "repo");
    mkdirSync(repo);
    execFileSync("git", ["init", "-q", repo]);
    oldHome = process.env.HOME;
    process.env.HOME = root; process.env.USERPROFILE = root; // resolveConfigDir reads the process env (D-M1-T3-5)
    env = { HOME: root, USERPROFILE: root, CLAUDE_PROJECT_DIR: repo, PATH: process.env.PATH };
    mkdirSync(join(repo, ".claude", "agents"), { recursive: true });
    writeFileSync(join(repo, ".claude", "agents", "reader.md"), "---\nname: reader\ntools: Read\n---\nreads\n");
    writeFileSync(join(repo, ".claude", "agents", "sheller.md"), "---\nname: sheller\ntools: Bash\n---\nruns\n");
  });

  after(() => {
    process.env.HOME = oldHome;
    rmTemp(root);
  });

  function dbFile() {
    const projects = join(root, ".context-mode", "projects");
    if (!existsSync(projects)) return null;
    const keys = readdirSync(projects);
    return keys.length === 0 ? null : join(projects, keys[0], "context.db");
  }

  function query(sql, ...args) {
    const f = dbFile();
    if (f === null || !existsSync(f)) return [];
    const db = new DatabaseSync(f, { readOnly: true });
    try { return db.prepare(sql).all(...args); } finally { db.close(); }
  }

  async function waitRows(sql, args, n) {
    const end = Date.now() + 5000;
    for (;;) {
      const rows = query(sql, ...args);
      if (rows.length >= n || Date.now() > end) return rows;
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  function cc(fields) {
    return { session_id: "s-" + Math.random().toString(36).slice(2), cwd: repo, ...fields };
  }

  // D-M7-SV-1: a Bash replace is the Bash output shape {stdout, stderr, interrupted}; other tools get a string.
  function replacedText(v) {
    if (typeof v === "string") return v;
    // D-R33-CC-SHELL-1: the host's own Bash object; only stdout and stderr change.
    for (const k of ["interrupted", "stderr", "stdout"]) assert.ok(k in v, k);
    assert.equal(v.stderr, "");
    assert.equal(v.interrupted, false);
    return v.stdout;
  }

  function parsed(out) {
    assert.equal(out.exitCode, 0);
    return out.stdout === "" ? null : JSON.parse(out.stdout).hookSpecificOutput;
  }

  function captureStderr() {
    const lines = [];
    const orig = process.stderr.write.bind(process.stderr);
    process.stderr.write = (c) => { lines.push(String(c)); return true; };
    return { lines, restore: () => { process.stderr.write = orig; } };
  }

  test("unknown agent id: empty stdout, exit 0", async () => {
    assert.deepEqual(await handleHook("nope", {}, env), { stdout: "", exitCode: 0 });
  });

  test("decode failure: allow shape and one stderr line", async () => {
    const cap = captureStderr();
    let out;
    try { out = await handleHook("claude-code", { hook_event_name: "Nope" }, env); } finally { cap.restore(); }
    assert.deepEqual(out, { stdout: "", exitCode: 0 });
    assert.equal(cap.lines.length, 1);
    assert.ok(cap.lines[0].startsWith("hooks: decode failed: "));
  });

  // #1477: a subprocess host owns no terminal, so its hook keeps the one stderr line. Pi, OMP and OpenCode run handleHook in
  // their own process, where stderr is the host's TUI: there the failure writes 0 B to stderr. Both keep the hook-errors.log
  // line (D-HNE-GUARD-1, doctor D5).
  test("#1477 decode failure: in-process hosts write 0 B to stderr, claude-code keeps its line, all log it", async () => {
    const logged = () => { try { return readFileSync(hookLogPath(env), "utf8").split("\n").filter((l) => l !== "").length; } catch { return 0; } };
    const run = async (agent, raw) => {
      const before = logged();
      const cap = captureStderr();
      let out;
      try { out = await handleHook(agent, raw, env); } finally { cap.restore(); }
      return { out, stderr: cap.lines.join(""), logged: logged() - before };
    };
    for (const agent of ["pi", "omp", "opencode"]) {
      const r = await run(agent, { type: "Nope" });
      assert.deepEqual(r.out.exitCode, 0);
      assert.equal(r.stderr, "", `${agent}: nothing on the host's terminal`);
      assert.equal(r.logged, 1, `${agent}: one hook-errors.log line`);
    }
    const cc = await run("claude-code", { hook_event_name: "Nope" });
    assert.ok(cc.stderr.startsWith("hooks: decode failed: "), cc.stderr);
    assert.equal(cc.logged, 1, "claude-code: one hook-errors.log line");
  });

  test("no project: allow, no hint, no DB", async () => {
    const bare = { HOME: root, USERPROFILE: root, PATH: process.env.PATH };
    const out = await handleHook("claude-code", cc({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "curl https://x.y" } }), bare);
    assert.deepEqual(out, { stdout: "", exitCode: 0 });
  });

  // D-1670-RESUME-ROWS-1 (#1670): the hint says "this session may have run before", so it goes out only when the journal
  // holds a row of this session. ctx_resume reads this session only, so on a new session it had nothing to give.
  for (const [agent, tool] of [["claude-code", "mcp__plugin_context-mode_context-mode__ctx_resume"], ["codex", "mcp__context_mode__ctx_resume"]]) {
    test(`[#1670] ${agent}: a new session gets no resume hint, a session with rows gets it once (GP3/hint-once-per-session, GP6/hint-names-platform-tool)`, async () => {
      const sid = "resume-rows-" + agent;
      const start = (source) => handleHook(agent, { ...cc({ hook_event_name: "SessionStart", source }), session_id: sid }, env);
      assert.equal((await start("startup")).stdout, "", "a new session has nothing to resume");
      await handleHook(agent, { ...cc({ hook_event_name: "UserPromptSubmit", prompt: "fix the parser" }), session_id: sid }, env);
      assert.ok(parsed(await start("resume")).additionalContext.includes("Call " + tool + " for a summary"), "a resumed session with rows gets the hint");
      assert.equal((await start("resume")).stdout, "", "once per session");
    });
  }

  test("SessionStart compact on claude-code (compactSummary none, D-M7-CL-1): the renderState block, not the pointer", async () => {
    const out = await handleHook("claude-code", cc({ hook_event_name: "SessionStart", source: "compact" }), env);
    const text = parsed(out).additionalContext;
    assert.ok(text.startsWith("<context_mode_state ") && text !== COMPACT_POINTER_LINE, text);
  });

  test("SessionStart compact on codex (compactSummary none): the renderState block, not the pointer (M4, D-M4-H2-4)", async () => {
    const out = await handleHook("codex", cc({ hook_event_name: "SessionStart", source: "compact" }), env);
    const text = parsed(out).additionalContext;
    assert.ok(text.startsWith("<context_mode_state ") && text !== COMPACT_POINTER_LINE, text);
  });

  test("UserPromptSubmit: detached prompt row, allow", async () => {
    const p = cc({ hook_event_name: "UserPromptSubmit", prompt: "find the bug" });
    const out = await handleHook("claude-code", p, env);
    assert.deepEqual(out, { stdout: "", exitCode: 0 });
    const rows = await waitRows("SELECT kind, body, ok FROM events WHERE session_id = ?", [p.session_id], 1);
    assert.deepEqual(rows.map((r) => ({ ...r })), [{ kind: "prompt", body: "find the bug", ok: 1 }]);
  });

  test("PreCompact (vscode, pending-flag): sets the pending_compact meta key", async () => {
    // D-HF-VSCODE-PROJECT-1: a vscode hook resolves its project from the payload cwd.
    const p = cc({ hook_event_name: "PreCompact" });
    await handleHook("vscode", p, { ...env, CLAUDE_PROJECT_DIR: "" });
    assert.deepEqual(query("SELECT value FROM meta WHERE key = ?", PENDING_COMPACT_META_PREFIX + p.session_id).map((r) => r.value), ["1"]);
    // No cwd in the payload: no project, so no flag.
    const q = cc({ hook_event_name: "PreCompact", cwd: "" });
    await handleHook("vscode", q, { ...env, CLAUDE_PROJECT_DIR: "" });
    assert.equal(query("SELECT value FROM meta WHERE key = ?", PENDING_COMPACT_META_PREFIX + q.session_id).length, 0);
  });

  test("PreCompact (gemini PreCompress, pending-flag): sets pending_compact:<sid> = 1 (ADR-0009 §6)", async () => {
    const p = cc({ hook_event_name: "PreCompress" });
    const out = await handleHook("gemini", p, env);
    assert.deepEqual(out, { stdout: "", exitCode: 0 });
    const rows = query("SELECT value FROM meta WHERE key = ?", PENDING_COMPACT_META_PREFIX + p.session_id);
    assert.deepEqual(rows.map((r) => r.value), ["1"]);
  });

  // D-M7-RR-1: claude-code now allows curl (run, then replace); codex (no replace) keeps the deny.
  test("PreToolUse curl: deny, never updatedInput (GP3/no-updated-input-rewrite)", async () => {
    const out = parsed(await handleHook("codex", cc({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "curl https://example.com" } }), env));
    assert.equal(out.permissionDecision, "deny");
    assert.equal("updatedInput" in out, false);
  });

  test("PreToolUse ctx_execute: empty stdout, no fields (GP3/no-empty-fields)", async () => {
    const out = await handleHook("claude-code", cc({ hook_event_name: "PreToolUse", tool_name: "mcp__plugin_context-mode_context-mode__ctx_execute", tool_input: { language: "shell", code: "ls" } }), env);
    assert.deepEqual(out, { stdout: "", exitCode: 0 });
  });

  // D-M7-RR-2 (owner decision 2026-10-20): no PreToolUse/PostToolUse hint on any row; these were hint tests.
  test("PreToolUse Bash, Grep, Read, other MCP: empty allow, no hint, every call (D-M7-RR-2)", async () => {
    const calls = [
      ["Bash", { command: "ls" }], ["Bash", { command: "npm test" }], ["Grep", { pattern: "x" }],
      ["Read", { file_path: join(repo, "nope.txt") }], ["mcp__foo__bar", {}],
    ];
    for (const [tool_name, tool_input] of calls) {
      const p = cc({ hook_event_name: "PreToolUse", tool_name, tool_input });
      for (let i = 0; i < 3; i++) assert.deepEqual(await handleHook("claude-code", p, env), { stdout: "", exitCode: 0 }, tool_name);
    }
  });

  test("PostToolUse at or under REPLACE_TRIGGER_BYTES: empty allow, zero added bytes (D-M7-RR-1, D-M7-SV-1)", async () => {
    for (const agent of ["claude-code", "codex"]) {
      const p = cc({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "ls" }, tool_response: { stdout: "x".repeat(REPLACE_TRIGGER_BYTES - 10), stderr: "" } });
      assert.deepEqual(await handleHook(agent, p, env), { stdout: "", exitCode: 0 }, agent);
    }
  });

  test("GP3/tool-prefix-standalone-mcp: Qwen PreToolUse shell gets no hint (D-M7-RR-2)", async () => {
    const out = await handleHook("qwen", cc({ hook_event_name: "PreToolUse", tool_name: "run_shell_command", tool_input: { command: "ls" } }), { ...env });
    assert.equal(out.stdout, "");
  });

  test("GP6/no-false-shell-error-capture: Bash exit 0 with 'Error' text is a cmd row, ok 1", async () => {
    const p = cc({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "echo  'Error: none'" }, tool_response: "Error: none" });
    await handleHook("claude-code", p, env);
    const rows = await waitRows("SELECT kind, ok, key, exit_code FROM events WHERE session_id = ?", [p.session_id], 1);
    assert.deepEqual(rows.map((r) => ({ ...r })), [{ kind: "cmd", ok: 1, key: "Bash:echo 'Error: none'", exit_code: null }]);
  });

  test("PostToolUse failure: toolerr row with stable JSON key and the Exit code digits", async () => {
    const p = cc({ hook_event_name: "PostToolUse", tool_name: "Grep", tool_input: { pattern: "x", path: "src" }, tool_response: { is_error: true, content: "Exit code 2\nboom" } });
    await handleHook("claude-code", p, env);
    const rows = await waitRows("SELECT kind, ok, key, path FROM events WHERE session_id = ?", [p.session_id], 1);
    assert.deepEqual(rows.map((r) => ({ ...r })), [{ kind: "toolerr", ok: 0, key: 'Grep:{"path":"src","pattern":"x"}', path: "src" }]);
  });

  test("PostToolUseFailure (#1408, ADR-0009 §1): a failed Claude Code host tool writes a toolerr row, hook output stays empty", async () => {
    const p = cc({ hook_event_name: "PostToolUseFailure", tool_name: "Grep", tool_input: { pattern: "y", path: "lib" }, tool_use_id: "toolu_f1", error: "Exit code 2\nboom", is_interrupt: false, duration_ms: 7 });
    const out = await handleHook("claude-code", p, env);
    assert.equal(out.stdout, "");
    const rows = await waitRows("SELECT kind, ok, key, path FROM events WHERE session_id = ?", [p.session_id], 1);
    assert.deepEqual(rows.map((r) => ({ ...r })), [{ kind: "toolerr", ok: 0, key: 'Grep:{"path":"lib","pattern":"y"}', path: "lib" }]);
    // The host takes only additionalContext on this event: a large error gets no replace, the hook output stays empty.
    const big = cc({ hook_event_name: "PostToolUseFailure", tool_name: "Bash", tool_input: { command: "make" }, tool_use_id: "toolu_f2", error: "Exit code 1\n" + "e".repeat(20000) });
    assert.equal((await handleHook("claude-code", big, env)).stdout, "");
    const bigRows = await waitRows("SELECT kind, ok, bytes, returned_bytes FROM events WHERE session_id = ?", [big.session_id], 1);
    assert.deepEqual(bigRows.map((r) => ({ ...r })), [{ kind: "toolerr", ok: 0, bytes: 20012, returned_bytes: 20012 }]);
  });

  test("PostToolUseFailure (#1449, ADR-0009 §1): a failed third-party MCP call starts the hook and writes a toolerr row", async () => {
    const tool = "mcp__plugin_agy-fast_fast__run_checks";
    const dir = join(root, "pkg-1449");
    mkdirSync(dir, { recursive: true });
    generateManifests(dir);
    const [fail] = JSON.parse(readFileSync(join(dir, "hooks", "claude-code.json"), "utf8")).hooks.PostToolUseFailure;
    assert.ok(new RegExp(fail.matcher).test(tool), "Claude Code starts the PostToolUseFailure hook for " + tool);
    const p = cc({ hook_event_name: "PostToolUseFailure", tool_name: tool, tool_input: { checks: ["test"] }, tool_use_id: "toolu_f1449", error: "Exit code 3\nchecks failed", is_interrupt: false, duration_ms: 12 });
    assert.equal((await handleHook("claude-code", p, env)).stdout, "");
    const rows = await waitRows("SELECT kind, ok, key FROM events WHERE session_id = ?", [p.session_id], 1);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].kind, "toolerr");
    assert.equal(rows[0].ok, 0);
    assert.ok(rows[0].key.startsWith("mcp:plugin_agy-fast_fast:run_checks:"), rows[0].key);
  });

  test("PostToolUse Edit: edit row with the file path", async () => {
    const p = cc({ hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: "/a/b.ts" }, tool_response: "ok" });
    await handleHook("claude-code", p, env);
    const rows = await waitRows("SELECT kind, path FROM events WHERE session_id = ?", [p.session_id], 1);
    assert.deepEqual(rows.map((r) => ({ ...r })), [{ kind: "edit", path: "/a/b.ts" }]);
  });

  // #1453: the Claude Code Edit tool_response holds originalFile; the model sees a short confirmation only.
  // The edit row counts what reached the model (PRD §12, D-STATS-RET-1), and its body does not keep the old file.
  test("#1453: PostToolUse Edit with originalFile: edit row bytes and body leave the old file out", async () => {
    const original = "x".repeat(50000) + "\nconst a = 1;\n";
    const resp = { filePath: "/a/big.ts", oldString: "const a = 1;", newString: "const a = 2;", originalFile: original, structuredPatch: [{ oldStart: 2, oldLines: 1, newStart: 2, newLines: 1, lines: ["-const a = 1;", "+const a = 2;"] }], userModified: false, replaceAll: false };
    const p = cc({ hook_event_name: "PostToolUse", tool_name: "Edit", tool_input: { file_path: "/a/big.ts", old_string: "const a = 1;", new_string: "const a = 2;" }, tool_use_id: "toolu_e1453", tool_response: resp });
    await handleHook("claude-code", p, env);
    const rows = await waitRows("SELECT kind, path, bytes, sandbox_bytes, returned_bytes, body FROM events WHERE session_id = ?", [p.session_id], 1);
    assert.equal(rows.length, 1);
    const r = rows[0];
    assert.equal(r.kind, "edit");
    assert.equal(r.path, "/a/big.ts");
    assert.ok(r.returned_bytes < 1024, "edit row counts " + r.returned_bytes + " B as sent");
    assert.ok(r.sandbox_bytes < 1024 && r.bytes < 1024, "edit row bytes " + r.bytes + "/" + r.sandbox_bytes);
    assert.ok(!String(r.body).includes("x".repeat(100)), "edit row body holds originalFile");
  });

  test("PostToolUse: clean Read and own ctx_* tool write no row (A25, ADR-0009 §0)", async () => {
    const p = cc({ hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: "/x" }, tool_response: "text" });
    const q = cc({ hook_event_name: "PostToolUse", tool_name: "mcp__plugin_context-mode_context-mode__ctx_search", tool_input: {}, tool_response: "x" });
    await handleHook("claude-code", p, env);
    await handleHook("claude-code", q, env);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(query("SELECT 1 FROM events WHERE session_id IN (?, ?)", p.session_id, q.session_id).length, 0);
  });

  function bigText(bytes) {
    const lines = [];
    let n = 0;
    for (let i = 0; n < bytes; i++) {
      const l = "line " + i + (i % 50 === 0 ? " needle target" : " filler words here") + "\n";
      lines.push(l);
      n += l.length;
    }
    return lines.join("");
  }

  function subagentPost(text, type) {
    return cc({ hook_event_name: "PostToolUse", agent_id: "sub-1", agent_type: type, tool_name: "Read", tool_input: { file_path: "/big.log", description: "needle target" }, tool_response: text });
  }

  test("case C under OUTPUT_CAP: allow, nothing indexed", async () => {
    const out = await handleHook("claude-code", subagentPost("small", "reader"), env);
    assert.equal(out.stdout, "");
  });

  test("case C, OUTPUT_CAP < bytes <= SYNC_INDEX_MAX_BYTES: indexed inline, whole chunks replace (F1)", async () => {
    const text = bigText(40000);
    const p = subagentPost(text, "reader");
    const out = parsed(await handleHook("claude-code", p, env));
    const replaced = out.updatedToolOutput;
    assert.ok(Buffer.byteLength(replaced) <= REPLACE_RETURN_BYTES + 512, "within budget plus the more line");
    assert.ok(replaced.includes("needle target"));
    const src = query("SELECT label, bytes_total FROM sources WHERE session_id = ?", p.session_id);
    // bytes_total is the sum of chunk bytes (store rule): the trailing newline is not a chunk byte.
    assert.equal(src.length, 1);
    // D-CC-POINTER-4 (#1342): the label carries the call id (here the adapter's hash id), so two calls stay two sources.
    assert.ok(src[0].label.startsWith("subagent:Read:") && src[0].label !== "subagent:Read:0", src[0].label);
    assert.ok(src[0].bytes_total >= Buffer.byteLength(text) - 1, "the whole text is indexed, nothing cut");
    // Whole chunks only: the selected chunks, joined by one "\n", make up the body byte for byte.
    // D-CC-POINTER-1: a case C subagent gets a handle line with no ctx tool; the body is all before the last line.
    assert.equal(replaced.includes("ctx_"), false, replaced);
    const body = replaced.slice(0, replaced.lastIndexOf("\n"));
    const whole = chunkText(text, "text", REPLACE_CHUNK_BYTES).filter((c) => body.includes(c.text));
    assert.ok(whole.length > 0);
    const joined = whole.reduce((n, c) => n + Buffer.byteLength(c.text), 0) + whole.length - 1;
    assert.equal(joined, Buffer.byteLength(body), "the body is whole chunks, nothing cut");
  });

  test("case C, bytes > SYNC_INDEX_MAX_BYTES: in-memory selection, detached index (F1)", async () => {
    const text = bigText(SYNC_INDEX_MAX_BYTES * 2);
    const p = subagentPost(text, "reader");
    const out = parsed(await handleHook("claude-code", p, env));
    assert.ok(Buffer.byteLength(out.updatedToolOutput) <= REPLACE_RETURN_BYTES + 512);
    assert.ok(out.updatedToolOutput.includes("needle target"));
    const src = await waitRows("SELECT label FROM sources WHERE session_id = ?", [p.session_id], 1);
    assert.equal(src.length, 1);
  });

  test("case B PreToolUse deny: reason names run.mjs next to the hook bundle (D-M3-arch-3)", async () => {
    const cmd = "curl https://example.com/data";
    const p = cc({ hook_event_name: "PreToolUse", agent_id: "sub-2", agent_type: "sheller", tool_name: "Bash", tool_input: { command: cmd } });
    const out = parsed(await handleHook("claude-code", p, env));
    assert.equal(out.permissionDecision, "deny");
    const first = out.permissionDecisionReason.split("\n")[0];
    assert.ok(first.startsWith("node \""));
    assert.ok(first.includes(sep + "run.mjs\" " + Buffer.from(cmd).toString("base64url") + " "));
    // D-M3-F-7: the rest is the case-B text (drafts.md deny-subagent-run); it names no ctx_* tool the subagent lacks.
    const md = readFileSync(new URL("../docs/architecture/prompt-drafts.md", import.meta.url), "utf8");
    const at = md.indexOf("<!-- id: deny-subagent-run -->");
    const open = md.indexOf("```text\n", at) + "```text\n".length;
    assert.ok(at >= 0);
    assert.equal(out.permissionDecisionReason.slice(first.length + 1), md.slice(open, md.indexOf("\n```", open)));
    assert.equal(out.permissionDecisionReason.includes("ctx_"), false);
  });

  test("case A subagent (no agent file, inherits ctx tools): same deny as the main session", async () => {
    const p = cc({ hook_event_name: "PreToolUse", agent_id: "sub-3", tool_name: "Bash", tool_input: { command: "curl https://example.com" } });
    const out = parsed(await handleHook("claude-code", p, env));
    assert.equal(out.permissionDecision, "deny");
    assert.equal(out.permissionDecisionReason.startsWith("node "), false);
  });

  // D-SUB-NOCTX-1 (#1311, EarthChen): the reporter's hook replay. claude-code-guide has Bash, Read, WebFetch,
  // WebSearch and no ctx_* tool; a deny that names ctx_index / ctx_execute leaves it with no way to fetch.
  test("D-SUB-NOCTX-1 (#1311): built-in subagent without ctx tools: WebFetch and curl run (PostToolUse case C replaces)", async () => {
    const sub = { agent_id: "a-x", agent_type: "claude-code-guide" };
    for (const [tool_name, tool_input] of [["WebFetch", { url: "https://example.com" }], ["Bash", { command: "curl -s https://example.com" }],
      ["Bash", { command: "curl -s https://example.com | head -5" }], ["Bash", { command: "wget -qO- https://example.com" }]]) {
      const out = await handleHook("claude-code", cc({ hook_event_name: "PreToolUse", ...sub, tool_name, tool_input }), env);
      assert.equal(out.stdout, "", tool_name + " " + JSON.stringify(tool_input) + ": " + out.stdout);
    }
  });

  test("D-SUB-NOCTX-1 (#1311): a defined tool set without ctx tools gets no ctx_* deny; a codex unknown type keeps the deny", async () => {
    const web = cc({ hook_event_name: "PreToolUse", agent_id: "sub-r", agent_type: "reader", tool_name: "WebFetch", tool_input: { url: "https://example.com" } });
    assert.equal((await handleHook("claude-code", web, env)).stdout, "");
    const sh = cc({ hook_event_name: "PreToolUse", agent_id: "sub-s", agent_type: "sheller", tool_name: "WebFetch", tool_input: { url: "https://example.com" } });
    assert.equal((await handleHook("claude-code", sh, env)).stdout, "");
    // codex has no replace channel: an agent type no source defines keeps decision0 (case C, D-M3-H2-4).
    const cx = cc({ hook_event_name: "PreToolUse", agent_id: "sub-c", agent_type: "worker", tool_name: "Bash", tool_input: { command: "curl https://example.com" } });
    assert.equal(parsed(await handleHook("codex", cx, env)).permissionDecision, "deny");
  });

  // ---------- D-M7-RR-1: main agent "run, then replace" (owner decision 2026-10-20) ----------

  function mainBashPost(stdout, description = "needle target") {
    return cc({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "cat big.log", description }, tool_use_id: "toolu_" + Math.random().toString(36).slice(2), tool_response: { stdout, stderr: "", interrupted: false, isImage: false } });
  }

  function searchCtx(sessionId) {
    const f = dbFile();
    const projectDir = join(f, "..");
    const projectKey = projectDir.split(sep).pop();
    return {
      project: { projectKey, projectDir, dbPath: f, worktree: repo, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" },
      sessionId, turn: 1, signal: new AbortController().signal,
    };
  }

  test("D-M7-RR-1: main-agent Bash over OUTPUT_CAP on claude-code: selected whole chunks + more line, full output indexed", async () => {
    const text = bigText(40000);
    const p = mainBashPost(text);
    const out = parsed(await handleHook("claude-code", p, env));
    const replaced = replacedText(out.updatedToolOutput);
    assert.equal(typeof replaced, "string");
    assert.ok(Buffer.byteLength(replaced) <= REPLACE_RETURN_BYTES + 512, "within budget plus the more line");
    assert.ok(Buffer.byteLength(replaced) < Buffer.byteLength(text));
    assert.ok(replaced.includes("needle target"));
    const more = replaced.lastIndexOf("\nCut, ");
    assert.ok(more > 0, "the more line names ctx_search");
    const body = replaced.slice(0, more);
    // Whole chunks of the plain stdout (not the JSON tool_response): nothing cut, no escaped newlines.
    const whole = chunkText(text, "text", REPLACE_CHUNK_BYTES).filter((c) => body.includes(c.text));
    assert.ok(whole.length > 0);
    const joined = whole.reduce((n, c) => n + Buffer.byteLength(c.text), 0) + whole.length - 1;
    assert.equal(joined, Buffer.byteLength(body), "the body is whole chunks, nothing cut");
    const src = query("SELECT id, label, bytes_total FROM sources WHERE session_id = ?", p.session_id);
    assert.equal(src.length, 1);
    // D-CR3-HANDLE-1: the more line names the stored source by its short id (ctx_search resolves it to the label).
    assert.ok(replaced.slice(more).includes(JSON.stringify("s" + Number(src[0].id).toString(36))), "the more line names the source id");
    assert.ok(src[0].bytes_total >= Buffer.byteLength(text) - 1, "the whole output is indexed, nothing cut");
    // The full output is findable: a chunk the replace dropped comes back from ctx_search, by a line only it holds.
    const all = chunkText(text, "text", REPLACE_CHUNK_BYTES);
    // D-M7-SV-1: with small chunks the first dropped chunk holds one-digit line numbers, which are not a
    // distinct query; take the first dropped chunk with a line number of 3+ digits (same assertion below).
    const gone = all.find((c) => !body.includes(c.text) && /^line \d{3,} filler/m.test(c.text));
    assert.ok(gone !== undefined, "some chunk was not in the replaced text");
    // D-M7-SV-3: a 48-byte chunk holds one or two whole lines, so the probe line may be the chunk's first line.
    const inner = gone.text.split("\n").find((l) => /^line \d{3,} filler/.test(l));
    const num = inner.split(" ")[1];
    const r = await ctxSearch.handler({ queries: ["line " + num + " filler"], scope: "session", source: src[0].label }, searchCtx(p.session_id));
    assert.equal(r.isError, false, r.text);
    assert.ok(r.text.includes(src[0].label + " #" + gone.ord + ":"), "ctx_search finds the dropped chunk: ord " + gone.ord + " num " + num + "\n" + r.text.slice(0, 600));
  });

  test("D-CC-SHAPE-1 (#1304): main-agent Read over the trigger: updatedToolOutput is Read's file object, never a string", async () => {
    const text = bigText(40000);
    const n = text.split("\n").length;
    const file = { filePath: "/big.log", content: text, numLines: n, startLine: 1, totalLines: n };
    const p = cc({ hook_event_name: "PostToolUse", tool_name: "Read", tool_use_id: "toolu_read_1", tool_input: { file_path: "/big.log" }, tool_response: { type: "text", file } });
    const out = parsed(await handleHook("claude-code", p, env));
    const r = out.updatedToolOutput;
    assert.equal(typeof r, "object", "Read replace is an object (Claude Code drops a string)");
    assert.equal(r.type, "text");
    // D-R33-CC-READ-LINES-1: startLine and numLines follow the kept lines; every other file field is kept.
    assert.deepEqual({ ...r.file, content: "", startLine: 0, numLines: 0 }, { ...file, content: "", startLine: 0, numLines: 0 }, "every other file field is kept");
    const shown = r.file.content.split("\n");
    assert.equal(r.file.numLines, shown.length);
    const lines = text.split("\n");
    for (let i = 0; i < shown.length - 1; i++) assert.equal(shown[i], lines[r.file.startLine - 1 + i], "line " + (r.file.startLine + i) + " is that file line");
    assert.ok(Buffer.byteLength(r.file.content) < Buffer.byteLength(text), "the content is replaced");
    assert.ok(r.file.content.includes(CCP + "ctx_search("), "the more line names ctx_search");
  });

  test("D-M7-RR-3: no Bash description: the intent is the command text, never an empty query", async () => {
    const p = mainBashPost(bigText(40000), undefined);
    delete p.tool_input.description;
    const out = parsed(await handleHook("claude-code", p, env));
    const replaced = replacedText(out.updatedToolOutput);
    const more = replaced.slice(replaced.lastIndexOf("\nCut, "));
    assert.ok(!more.includes('ctx_search({queries:[""]'), "the ranked query is never empty: " + more);
    assert.ok(more.includes("cat big.log"), "the more line queries the command text: " + more);
  });

  test("D-M7-RR-3: no description on Read, Grep, WebFetch: file path, pattern, URL are the intent", async () => {
    for (const [tool, input, want] of [["Read", { file_path: "/tmp/big.log" }, "/tmp/big.log"], ["Grep", { pattern: "needle target" }, "needle target"], ["WebFetch", { url: "https://example.com/x" }, "https://example.com/x"]]) {
      const p = cc({ hook_event_name: "PostToolUse", tool_name: tool, tool_input: input, tool_use_id: "toolu_" + tool, tool_response: bigText(40000) });
      const out = parsed(await handleHook("claude-code", p, env));
      if (typeof out.updatedToolOutput !== "string") continue; // row has no replace channel for this tool
      const replaced = out.updatedToolOutput;
      const more = replaced.slice(replaced.lastIndexOf("\nCut, "));
      // D-1480-STUB-READ-1 (#1480): a whole Read names the ordered read (queries:[""]) as its one call, not its path.
      if (tool === "Read") {
        // D-1526-READ-LINES-1 (#1526): and the line names the output's line count.
        const readLines = bigText(40000).split("\n").length - 1;
        assert.ok(more.includes(', stored whole. Call ' + CCP + 'ctx_search({queries:[""], source:') && more.includes("}) (all " + readLines + " lines)"), "Read: the ordered read is the one call: " + more);
        continue;
      }
      assert.ok(!more.includes('ctx_search({queries:[""]'), tool + ": the ranked query is never empty: " + more);
      assert.ok(more.includes(want), tool + ": the more line queries " + want + ": " + more);
    }
  });

  // #1445: "OMP: the replace pointer for `read` uses the tool name as the query". Pi, OMP (`path`, intent `i`) and
  // OpenCode (`filePath`) read inputs name the file under READ_PATH_KEYS, so the pointer query was that path, not "read".
  // D-1480-STUB-READ-1 (#1480): a whole read now names the ordered read, queries:[""], which gives the file back in order.
  test("#1445: a pi, omp or opencode read replace names the ordered read, never the tool name", async () => {
    const text = Array.from({ length: 300 }, (_, k) => "line " + (k + 1) + " spill payload alpha beta gamma delta " + "x".repeat(30)).join("\n");
    const cases = [
      ["omp", { type: "tool_result", sessionId: "s-1445-omp", cwd: repo, toolName: "read", toolCallId: "c1", input: { path: "/tmp/omp-9.log", i: "Reading log file" }, content: [{ type: "text", text }], isError: false }, "/tmp/omp-9.log"],
      ["pi", { type: "tool_result", sessionId: "s-1445-pi", cwd: repo, toolName: "read", toolCallId: "c2", input: { path: "/tmp/spill-9.log" }, content: [{ type: "text", text }], isError: false }, "/tmp/spill-9.log"],
      ["opencode", { type: "execute.after", sessionID: "s-1445-oc", directory: repo, tool: "read", args: { filePath: "/tmp/oc-9.log" }, callID: "c3", output: text }, "/tmp/oc-9.log"],
    ];
    // The handle line is a string somewhere in the host's JSON reply: walk the parsed reply to it.
    const pointer = (v) => typeof v === "string" ? (v.includes("queries:[") ? v : null)
      : v && typeof v === "object" ? Object.values(v).map(pointer).find((x) => x !== null) ?? null : null;
    const got = {};
    for (const [agent, raw, want] of cases) {
      const out = await handleHook(agent, raw, env);
      assert.equal(out.exitCode, 0);
      let reply;
      try { reply = JSON.parse(out.stdout); } catch { reply = out.stdout; } // opencode replies with the text itself
      const line = pointer(reply);
      assert.ok(line !== null, agent + ": the read output is replaced with a ctx_search pointer: " + out.stdout.slice(0, 300));
      assert.ok(Buffer.byteLength(out.stdout) < Buffer.byteLength(text), agent + ": savings stay: the replace is smaller than the output");
      const at = line.indexOf("queries:[") + 8;
      const queries = JSON.parse(line.slice(at, line.indexOf("], source:", at) + 1));
      got[agent] = queries.length === 1 && queries[0] === "" && line.includes(", stored whole. Call ") && !line.includes(want);
    }
    assert.deepEqual(got, { omp: true, pi: true, opencode: true }, "each pointer names the ordered read of the stored file");
  });

  // #1668: an OpenCode websearch has only `query` in its args (opencode.ai/docs/tools), so the intent fell back to the tool
  // name "websearch": the handle query was ["websearch", <prompt words>] and the preview was ranked by the last prompt, not
  // by what was searched. `query` now sits in the intent list after url (D-M7-RR-3, D-1445-READ-QUERY-1).
  test("[#1668] an opencode websearch replace takes its query as the intent: the handle query and the preview follow it", async () => {
    await handleHook("opencode", { type: "prompt", sessionID: "s-1668", directory: repo, message: "network id working now" }, env);
    const text = Array.from({ length: 200 }, (_, k) => k === 120 ? "OpenWrt Archer C6 v3.20 support firmware: supported since 23.05"
      : "Installed on 4 devices, network id working now, item " + k + " lorem ipsum dolor").join("\n");
    const out = await handleHook("opencode", { type: "execute.after", sessionID: "s-1668", directory: repo, tool: "websearch",
      args: { query: "OpenWrt TP-Link Archer C6 v3.20 support firmware" }, callID: "c-1668", output: text }, env);
    assert.ok(out.stdout.includes('ctx_search({queries:["OpenWrt TP-Link Archer C6 v3.20 support firmware"'), out.stdout.slice(-300));
    assert.ok(!out.stdout.includes('"websearch"'), "the tool name is not the query");
    assert.ok(out.stdout.includes("OpenWrt Archer C6 v3.20 support firmware: supported since 23.05"), "the preview holds the searched line");
    assert.ok(Buffer.byteLength(out.stdout) < Buffer.byteLength(text), "savings stay");
  });

  // #1667 (D-HA-GEMINI-HINT-1): the second handle query took any prompt word the output holds, so it read
  // "an configurations it" or "3 4 5". ctx_search drops stopwords (D-SEARCH-2) and a one-character prefix term matches
  // almost every line, so those words named nothing. The hint keeps the words ctx_search ranks by.
  test("[#1667] the prompt words of a handle query drop stopwords and one-character words; none left keeps the plain line", async () => {
    const { askedWords } = await import("../src/core/hooks/handle-query.ts");
    const text = Array.from({ length: 50 }, (_, k) => "row " + k + " 3 4 5 it s or an of the configurations value").join("\n");
    assert.equal(askedWords("cat cfg.txt", "why is it s 3 4 5 or an configurations of the message corrupt", text), "configurations");
    assert.equal(askedWords("cat cfg.txt", "is it 3 or 4 of the s", text), "", "only stopwords and one-character words: no second query");
    assert.equal(askedWords("cat cfg.txt", "find the 404 on row 17", "GET /x 404\nrow 17 ok\n"), "17 404 row", "digit words of two or more characters stay");
    await handleHook("opencode", { type: "prompt", sessionID: "s-1667", directory: repo, message: "why is it s 3 4 5 or an of the message" }, env);
    const out = await handleHook("opencode", { type: "execute.after", sessionID: "s-1667", directory: repo, tool: "bash",
      args: { command: "cat cfg.txt" }, callID: "c-1667", output: Array.from({ length: 300 }, (_, k) => "row " + k + " 3 4 5 it s or an of the value " + "x".repeat(20)).join("\n") }, env);
    assert.ok(out.stdout.includes('ctx_search({queries:["cat cfg.txt"], source:'), "no noise words in the handle query: " + out.stdout.slice(-200));
  });

  // D-R41-READ-OFFSET-1 (#1314, joucarvalho): "Read with offset/limit over 4 KB comes back as a 96 B ctx_search pointer".
  // A bounded Read is the user's own small window: the host's result reaches the model whole. A full Read still replaces.
  test("D-R41-READ-OFFSET-1: a Read with offset or limit over REPLACE_TRIGGER_BYTES is never replaced (#1314)", async () => {
    const content = bigText(REPLACE_TRIGGER_BYTES * 3);
    const n = content.split("\n").length;
    const file = { filePath: "/tmp/big.log", content, numLines: n, startLine: 120, totalLines: 9000 };
    for (const input of [{ file_path: "/tmp/big.log", offset: 120, limit: n }, { file_path: "/tmp/big.log", limit: n }, { file_path: "/tmp/big.log", offset: 120 }]) {
      const p = cc({ hook_event_name: "PostToolUse", tool_name: "Read", tool_input: input, tool_use_id: "toolu_r", tool_response: { type: "text", file } });
      assert.equal(parsed(await handleHook("claude-code", p, env)), null, JSON.stringify(input));
    }
    const full = cc({ hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: "/tmp/big.log" }, tool_use_id: "toolu_f", tool_response: { type: "text", file } });
    assert.equal(typeof parsed(await handleHook("claude-code", full, env)).updatedToolOutput, "object", "a full Read over the trigger still replaces");
  });

  // D-R48-OWN-FILE-1 (#1326): "skill references and rule files under ~/.claude no longer load in full". A full Read of the
  // agent's own skill file over the trigger reaches the model whole; a project file of the same size still replaces.
  test("D-R48-OWN-FILE-1: a full Read of a skill reference under ~/.claude is never replaced (#1326)", async () => {
    const content = bigText(REPLACE_TRIGGER_BYTES * 3);
    const n = content.split("\n").length;
    const ref = join(root, ".claude", "skills", "deploy", "references", "api.md");
    mkdirSync(join(ref, ".."), { recursive: true });
    writeFileSync(ref, content);
    const own = { filePath: ref, content, numLines: n, startLine: 1, totalLines: n };
    const p = cc({ hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: ref }, tool_use_id: "toolu_own", tool_response: { type: "text", file: own } });
    assert.equal(parsed(await handleHook("claude-code", p, env)), null);
    const proj = join(repo, "big.md");
    const q = cc({ hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: proj }, tool_use_id: "toolu_proj", tool_response: { type: "text", file: { ...own, filePath: proj } } });
    assert.equal(typeof parsed(await handleHook("claude-code", q, env)).updatedToolOutput, "object", "a project file still replaces");
  });

  // D-R54-OWN-FILE-LINK-1 (#1345, EarthChen): "~/.claude/skills/<skill> is a symlink to a dir outside ~/.claude; a Read of
  // a >4096 B reference .md is replaced by a ctx_search pointer, the same file in a real dir passes whole".
  test("D-R54-OWN-FILE-LINK-1: a full Read of a skill reference under a symlinked ~/.claude/skills dir is never replaced (#1345)", async () => {
    const content = bigText(REPLACE_TRIGGER_BYTES * 3);
    const n = content.split("\n").length;
    const target = join(root, "dotfiles", "skills", "linked");
    mkdirSync(join(target, "references"), { recursive: true });
    writeFileSync(join(target, "references", "api.md"), content);
    writeFileSync(join(target, "references", "log.jsonl"), content);
    mkdirSync(join(root, ".claude", "skills"), { recursive: true });
    symlinkSync(target, join(root, ".claude", "skills", "linked"));
    const read = (filePath, id) => cc({ hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: filePath }, tool_use_id: id, tool_response: { type: "text", file: { filePath, content, numLines: n, startLine: 1, totalLines: n } } });
    const ref = join(root, ".claude", "skills", "linked", "references", "api.md");
    assert.equal(parsed(await handleHook("claude-code", read(ref, "toolu_link"), env)), null, "the linked skill reference reaches the model whole");
    const data = join(root, ".claude", "skills", "linked", "references", "log.jsonl");
    assert.equal(typeof parsed(await handleHook("claude-code", read(data, "toolu_link_data"), env)).updatedToolOutput, "object", "data through the same link still replaces");
    const direct = join(target, "references", "api.md");
    assert.equal(parsed(await handleHook("claude-code", read(direct, "toolu_link_direct"), env)), null, "the link target read by its own path is the same installed skill (D-1578-OWN-LINK-SOURCE-1)");
    // A ".." step through the link: path.resolve folds it to ~/.claude/skills/outside.md, the OS reads
    // dotfiles/skills/outside.md. That file is not an own file, so the Read still replaces (review r54 round 2).
    writeFileSync(join(root, "dotfiles", "skills", "outside.md"), content);
    const dotdot = [root, ".claude", "skills", "linked", "..", "outside.md"].join(sep);
    assert.equal(typeof parsed(await handleHook("claude-code", read(dotdot, "toolu_link_dotdot"), env)).updatedToolOutput, "object", "a .. step through the link still replaces");
  });

  // #1648 D-1648-OWN-CAT-1 (Runan92): "`cat` of an own instruction file is replaced on Claude Code; `Read` of the same file
  // passes whole". D-R48-OWN-FILE-1 lets the one-file shell dump of an own file through on PreToolUse; the PostToolUse
  // replace asked only Read. A Bash call whose whole output is one own file (one dump command, a `cd` before it allowed,
  // `~/` as the shell reads it) now reaches the model whole. Any other shell output, also one that only starts with the
  // own file, still replaces.
  test("[#1648] D-1648-OWN-CAT-1: a Bash cat of an own instruction file over the trigger reaches the model whole, as a Read does; other shell output still replaces", async () => {
    const content = bigText(REPLACE_TRIGGER_BYTES * 3);
    const dir = join(root, ".claude", "skills", "demo-1648");
    const ref = join(dir, "SKILL.md");
    mkdirSync(dir, { recursive: true });
    writeFileSync(ref, content);
    const proj = join(repo, "big-1648.md");
    writeFileSync(proj, content);
    const bash = (command, id) => cc({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command }, tool_use_id: "toolu_1648_" + id,
      tool_response: { stdout: content, stderr: "", interrupted: false, isImage: false } });
    // An unquoted word is read the shell's way, so a "\\" in it is an escape: on Windows the command names the path with "/".
    const word = (p) => p.split(sep).join("/");
    const whole = [["cat " + word(ref), "a"], ["cat '" + ref + "'", "b"], ["cd " + word(dir) + " && cat SKILL.md", "c"], ["cat ~/.claude/skills/demo-1648/SKILL.md", "d"]];
    for (const [command, id] of whole) assert.equal(parsed(await handleHook("claude-code", bash(command, id), env)), null, command);
    const replaced = [["cat " + proj, "e"], ["cat " + ref + " && cat " + proj, "f"], ["cat " + ref + " " + proj, "g"], ["cat " + ref + " | sort", "h"],
      ["grep -r rule " + join(root, ".claude"), "i"], ["cat " + ref + "; echo $(cat " + proj + ")", "j"], ["cat $(echo " + proj + ")", "k"]];
    for (const [command, id] of replaced) assert.equal(typeof parsed(await handleHook("claude-code", bash(command, id), env))?.updatedToolOutput, "object", command);
  });

  // #1404: "OpenCode: the skill tool result over 4096 B is replaced by a ctx_search pointer, so skills never load in
  // full". A skill load is instructions the model must read whole (README: "a loaded skill joins the prompt in full"),
  // as on Claude Code, whose PostToolUse matcher leaves Skill out. A shell output of the same size still replaces.
  test("#1404: an OpenCode skill tool result over the trigger reaches the model whole; bash still replaces", async () => {
    const body = "<skill_content name=\"deploy\">\n# Skill: deploy\n" + bigText(REPLACE_TRIGGER_BYTES * 3) + "</skill_content>\n";
    assert.ok(Buffer.byteLength(body) > REPLACE_TRIGGER_BYTES);
    const after = (tool, args, callID) => ({ type: "execute.after", sessionID: "s-1404", directory: repo, tool, args, callID, output: body });
    const skill = await handleHook("opencode", after("skill", { name: "deploy" }, "call_skill"), env);
    assert.deepEqual(skill, { stdout: "", exitCode: 0 }, "the skill body is left as the host made it");
    const shell = await handleHook("opencode", after("bash", { command: "cat big.md" }, "call_bash"), env);
    assert.equal(shell.exitCode, 0);
    assert.ok(shell.stdout.includes("ctx_search"), "a bash output of the same size still gets the pointer");
    assert.ok(Buffer.byteLength(shell.stdout) < Buffer.byteLength(body), "savings stay: bash output shrinks");
  });

  test("D-M7-RR-1: main-agent replace above SYNC_INDEX_MAX_BYTES: in-memory selection, detached index", async () => {
    const text = bigText(SYNC_INDEX_MAX_BYTES * 2);
    const p = mainBashPost(text);
    const out = parsed(await handleHook("claude-code", p, env));
    const replaced = replacedText(out.updatedToolOutput);
    assert.ok(Buffer.byteLength(replaced) <= REPLACE_RETURN_BYTES + 512);
    assert.ok(replaced.includes("needle target"));
    const src = await waitRows("SELECT label FROM sources WHERE session_id = ?", [p.session_id], 1);
    assert.equal(src.length, 1);
  });

  // D-STATS-RET-1: returned_bytes is what the model got. The row body stays the whole text.
  function statsSession(text, sessionId) {
    const line = text.split("\n").find((l) => l.startsWith("| session |"));
    const [produced, returned, saved] = line.split("|").slice(2, 5).map((c) => Number(c.trim().split(" ")[0]));
    return { produced, returned, saved };
  }

  test("D-STATS-RET-1: a replaced Bash output journals returned_bytes = the replace bytes, and ctx_stats shows the saving", async () => {
    const text = bigText(160000);
    const p = mainBashPost(text);
    const out = parsed(await handleHook("claude-code", p, env));
    const replaced = replacedText(out.updatedToolOutput);
    const rows = await waitRows("SELECT bytes, sandbox_bytes, returned_bytes, length(body) AS blen FROM events WHERE session_id = ? AND kind = 'cmd'", [p.session_id], 1);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].bytes, Buffer.byteLength(text));
    assert.equal(rows[0].sandbox_bytes, Buffer.byteLength(text));
    assert.equal(rows[0].returned_bytes, Buffer.byteLength(replaced), "returned_bytes is the replace text the model got");
    assert.equal(rows[0].blen, text.length, "the row body stays the whole text");
    const reply = await ctxStats.handler({}, searchCtx(p.session_id));
    const s = statsSession(reply.text, p.session_id);
    assert.equal(s.produced, Buffer.byteLength(text));
    assert.equal(s.returned, Buffer.byteLength(replaced));
    assert.ok(s.saved > 0, "Saved > 0 for the replaced call: " + reply.text);
  });

  // #1437: every output the hook replaced counts in ctx_stats (PRD §12 one formula, D-STATS-VALUE-1 (2)), also a
  // clean Read, which has no journal kind of its own (A25 covered the compaction journal, not the saving).
  test("#1437: a replaced Read journals a row with its bytes, and ctx_stats shows the saving", async () => {
    const text = bigText(160000);
    const p = cc({ hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: "/big.log", description: "needle target" }, tool_use_id: "toolu_r1437", tool_response: text });
    const out = parsed(await handleHook("claude-code", p, env));
    const replaced = replacedText(out.updatedToolOutput);
    const rows = await waitRows("SELECT sandbox_bytes, returned_bytes FROM events WHERE session_id = ? AND tool = 'Read'", [p.session_id], 1);
    assert.deepEqual(rows.map((r) => ({ ...r })), [{ sandbox_bytes: Buffer.byteLength(text), returned_bytes: Buffer.byteLength(replaced) }]);
    const s = statsSession((await ctxStats.handler({}, searchCtx(p.session_id))).text, p.session_id);
    assert.deepEqual(s, { produced: Buffer.byteLength(text), returned: Buffer.byteLength(replaced), saved: Buffer.byteLength(text) - Buffer.byteLength(replaced) });
  });

  // #1437: "By agent" shows each subagent type under its host; the host row stays the sum of all its calls.
  test("#1437: a replaced subagent call shows as its own row under the host in ctx_stats By agent", async () => {
    const text = bigText(160000);
    const p = cc({ hook_event_name: "PostToolUse", agent_id: "sub-1437", agent_type: "sheller", tool_name: "Bash", tool_input: { command: "cat big.log", description: "needle target" }, tool_use_id: "toolu_s1437", tool_response: { stdout: text, stderr: "", interrupted: false, isImage: false } });
    const replaced = replacedText(parsed(await handleHook("claude-code", p, env)).updatedToolOutput);
    await waitRows("SELECT 1 FROM events WHERE session_id = ? AND kind = 'cmd'", [p.session_id], 1);
    const reply = (await ctxStats.handler({}, searchCtx(p.session_id))).text;
    const line = reply.split("\n").find((l) => l.startsWith("| agent claude-code/sheller |"));
    assert.ok(line !== undefined, "no subagent row in the table: " + reply);
    const [made, sent] = line.split("|").slice(2, 4).map((c) => Number(c.trim().split(" ")[0]));
    assert.ok(made >= Buffer.byteLength(text) && sent >= Buffer.byteLength(replaced), line);
    assert.ok(reply.slice(reply.indexOf("By agent (this project)")).includes("\n    sheller "), "report row under the host: " + reply);
  });

  test("D-STATS-RET-1: an allowed small output journals returned_bytes = its bytes", async () => {
    const text = "x".repeat(REPLACE_TRIGGER_BYTES - 10);
    const p = mainBashPost(text);
    assert.deepEqual(await handleHook("claude-code", p, env), { stdout: "", exitCode: 0 });
    const rows = await waitRows("SELECT bytes, sandbox_bytes, returned_bytes FROM events WHERE session_id = ? AND kind = 'cmd'", [p.session_id], 1);
    assert.deepEqual(rows.map((r) => ({ ...r })), [{ bytes: text.length, sandbox_bytes: text.length, returned_bytes: text.length }]);
  });

  test("D-STATS-RET-1: a large output allowed whole (row with no replace channel) journals returned_bytes = its bytes", async () => {
    const text = bigText(40000);
    const p = mainBashPost(text);
    assert.deepEqual(await handleHook("codex", p, env), { stdout: "", exitCode: 0 });
    const rows = await waitRows("SELECT bytes, returned_bytes FROM events WHERE session_id = ? AND kind = 'cmd'", [p.session_id], 1);
    assert.deepEqual(rows.map((r) => ({ ...r })), [{ bytes: Buffer.byteLength(text), returned_bytes: Buffer.byteLength(text) }]);
  });

  // D-STATS-RET-2: a subagent call on a row with no replace channel gets no replace decision, so the model got the whole output.
  for (const host of ["codex", "qwen", "zcode"]) {
    test("D-STATS-RET-2: " + host + " subagent case C, large output, journals returned_bytes = its bytes and replaces nothing", async () => {
      const text = bigText(160000);
      const p = cc({ hook_event_name: "PostToolUse", agent_id: "sub-1", agent_type: "unknown-type", tool_name: "Bash", tool_input: { command: "cat x" }, tool_use_id: "toolu_c", tool_response: { stdout: text, stderr: "", interrupted: false, isImage: false } });
      assert.deepEqual(await handleHook(host, p, env), { stdout: "", exitCode: 0 });
      const rows = await waitRows("SELECT bytes, returned_bytes FROM events WHERE session_id = ? AND kind = 'cmd'", [p.session_id], 1);
      assert.deepEqual(rows.map((r) => ({ ...r })), [{ bytes: Buffer.byteLength(text), returned_bytes: Buffer.byteLength(text) }]);
    });
  }

  // D-STATS-RET-3: if the encode stage fails after a replace decision, the host gets the failure output (the whole
  // tool output), so the row says returned_bytes = result.bytes, not the replace length.
  test("D-STATS-RET-3: an encode failure after a replace decision journals returned_bytes = the output bytes", async () => {
    const text = bigText(160000);
    const p = mainBashPost(text);
    const out = await handleHook("claude-code", p, { ...env, CM_HOOK_FAULT: "encode" });
    assert.equal(out.exitCode, 0);
    assert.ok(!out.stdout.includes("updatedToolOutput"), "the host got no replace: " + out.stdout.slice(0, 200));
    const rows = await waitRows("SELECT bytes, returned_bytes FROM events WHERE session_id = ? AND kind = 'cmd'", [p.session_id], 1);
    assert.deepEqual(rows.map((r) => ({ ...r })), [{ bytes: Buffer.byteLength(text), returned_bytes: Buffer.byteLength(text) }]);
  });

  test("D-M7-SV-1: a 4-16K Bash output is replaced by at most REPLACE_RETURN_BYTES of whole small chunks plus the more line", async () => {
    const text = bigText(REPLACE_TRIGGER_BYTES * 2);
    const p = mainBashPost(text);
    const out = parsed(await handleHook("claude-code", p, env));
    const replaced = replacedText(out.updatedToolOutput);
    const more = replaced.lastIndexOf("\nCut, ");
    assert.ok(more > 0, "the more line names ctx_search");
    assert.ok(Buffer.byteLength(replaced.slice(0, more)) <= REPLACE_RETURN_BYTES);
    assert.ok(replaced.includes("needle target"));
    for (const c of chunkText(text, "text", REPLACE_CHUNK_BYTES)) assert.ok(c.bytes <= REPLACE_CHUNK_BYTES);
  });

  test("D-M7-SV-1: small chunks drop no byte: chunk bytes sum to the text bytes; the default chunking is unchanged", () => {
    const text = bigText(20000);
    const small = chunkText(text, "text", REPLACE_CHUNK_BYTES);
    assert.equal(small.reduce((n, c) => n + c.bytes, 0) + 1, Buffer.byteLength(text), "only the final newline is not a chunk byte");
    assert.deepEqual(chunkText(text, "text", 1 << 30), chunkText(text, "text"));
  });

  test("D-M2-MCP-1: a large non-ctx MCP result on claude-code is replaced by one text block; the full text is indexed", async () => {
    const text = bigText(40000);
    const p = cc({ hook_event_name: "PostToolUse", tool_name: "mcp__tix__list_tickets", tool_input: { description: "needle target" }, tool_use_id: "toolu_m1", tool_response: [{ type: "text", text }] });
    const out = parsed(await handleHook("claude-code", p, env));
    assert.ok(Array.isArray(out.updatedToolOutput) && out.updatedToolOutput.length === 1 && out.updatedToolOutput[0].type === "text");
    const replaced = out.updatedToolOutput[0].text;
    assert.ok(Buffer.byteLength(replaced) <= REPLACE_RETURN_BYTES + 512 && replaced.includes("needle target"));
    assert.equal(query("SELECT 1 FROM sources WHERE session_id = ?", p.session_id).length, 1);
  });

  test("D-M2-MCP-1: an MCP result with an image block, or a small one, stays as the host made it", async () => {
    const big = bigText(40000);
    const withImage = cc({ hook_event_name: "PostToolUse", tool_name: "mcp__tix__shot", tool_input: {}, tool_response: [{ type: "text", text: big }, { type: "image", data: "AAAA", mimeType: "image/png" }] });
    assert.deepEqual(await handleHook("claude-code", withImage, env), { stdout: "", exitCode: 0 });
    const small = cc({ hook_event_name: "PostToolUse", tool_name: "mcp__tix__get", tool_input: {}, tool_response: [{ type: "text", text: "tiny" }] });
    assert.deepEqual(await handleHook("claude-code", small, env), { stdout: "", exitCode: 0 });
  });

  test("D-M2-MCP-1: a large Grep content result keeps the Grep shape and swaps content", async () => {
    const resp = { mode: "content", numFiles: 0, filenames: [], content: bigText(40000), numLines: 900, totalLines: 900, appliedLimit: 250 };
    const p = cc({ hook_event_name: "PostToolUse", tool_name: "Grep", tool_input: { pattern: "needle target" }, tool_use_id: "toolu_g1", tool_response: resp });
    const out = parsed(await handleHook("claude-code", p, env));
    const u = out.updatedToolOutput;
    assert.deepEqual({ ...u, content: 0 }, { ...resp, content: 0 });
    assert.ok(Buffer.byteLength(u.content) < Buffer.byteLength(resp.content) && u.content.includes("needle target"));
  });

  // D-1372-ORDERED-READ-1 (#1372, @limekiln): an external MCP tool returns one JSON document the agent needs whole.
  // The replace keeps its stub (no new bytes on any replace); the way back is the pointer call, then each More: line.
  // On main 47b03fcc that walk took 113 calls for 24,575 B (5 chunks of 48 B a page) and left 77% of a one-line JSON
  // document unreachable. The pointer call now reads the document in order: at most ceil(S / OUTPUT_CAP) calls.
  const DOC_RECORDS = Array.from({ length: 80 }, (_, i) => ({ id: "rec-" + String(i).padStart(4, "0"), title: "Item number " + i + " of the catalog",
    status: i % 3 ? "open" : "closed", owner: "team-" + (i % 7), score: (i * 37) % 101, tags: ["alpha", "beta" + (i % 5)],
    note: "end-" + String(i).padStart(4, "0") + " lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod" }));
  const DOC_PRETTY = JSON.stringify({ kind: "document", count: 80, records: DOC_RECORDS }, null, 2);
  const DOC_COMPACT = JSON.stringify({ kind: "document", count: 80, records: DOC_RECORDS });
  const DOC_TOOL = "mcp__example__get_document";
  // A call line (handle line or More: line) as arguments: keys unquoted, values JSON.
  const callArgs = (line) => {
    let t = line.slice(line.indexOf("ctx_search({") + "ctx_search(".length);
    t = t.slice(0, t.indexOf("})") + 1);
    for (const k of ["queries", "scope", "source", "offset"]) t = t.split("{" + k + ":").join('{"' + k + '":').split(", " + k + ":").join(', "' + k + '":');
    return JSON.parse(t);
  };

  function replaceDoc(text, n) {
    return cc({ hook_event_name: "PostToolUse", tool_name: DOC_TOOL, tool_input: {}, tool_use_id: "toolu_01Doc1372" + n, tool_response: [{ type: "text", text }] });
  }

  test("D-1372-ORDERED-READ-1 (#1372): the replace stub of an MCP JSON document is unchanged, byte for byte", async () => {
    for (const [text, body] of [[DOC_PRETTY, '      "status": "open",\n\n        "beta4"\n      ],\n\n    }\n  ]\n}\n'], [DOC_COMPACT, ""]]) {
      const p = replaceDoc(text, text.length);
      const out = parsed(await handleHook("claude-code", p, env));
      const replaced = out.updatedToolOutput[0].text;
      const src = query("SELECT id FROM sources WHERE session_id = ?", p.session_id);
      assert.equal(src.length, 1);
      const id = "s" + Number(src[0].id).toString(36);
      const handle = "Cut, " + Buffer.byteLength(text) + " B. Call " + CCP + "ctx_search({queries:[" + JSON.stringify(DOC_TOOL) + "], source:" + JSON.stringify(id) + "}) ([\"\"] for all)";
      const twin = SEARCH_TWIN_LINE(join(dirname(process.argv[1]), SEARCH_WRAPPER_FILE), id, DOC_TOOL, realpathSync.native(repo));
      assert.equal(replaced, body + handle + twin);
    }
  });

  test("D-1372-ORDERED-READ-1 (#1372): the pointer and its More: lines give back the whole MCP JSON document in ceil(S / OUTPUT_CAP) calls", async () => {
    for (const text of [DOC_PRETTY, DOC_COMPACT]) {
      const S = Buffer.byteLength(text);
      const p = replaceDoc(text, "w" + text.length);
      const out = parsed(await handleHook("claude-code", p, env));
      const replaced = out.updatedToolOutput[0].text;
      const ctx = { project: resolveProject("claude-code", { env, argv: [], cwd: repo }), sessionId: p.session_id, turn: 1, signal: new AbortController().signal };
      let args = callArgs(replaced.slice(replaced.lastIndexOf("\n") + 1));
      let got = "";
      let calls = 0;
      let bytes = 0;
      while (args !== null && calls < 200) {
        const r = await ctxSearch.handler(args, ctx);
        calls++;
        bytes += Buffer.byteLength(r.text);
        assert.equal(r.isError, false, r.text.slice(0, 300));
        assert.ok(Buffer.byteLength(r.text) <= OUTPUT_CAP, "a reply fits OUTPUT_CAP: " + Buffer.byteLength(r.text));
        // An ordered page: one head line, the next stored bytes, then a More: line when bytes are left.
        const body = r.text.slice(r.text.indexOf("\n") + 1);
        const more = body.lastIndexOf("\nMore: ");
        got += more < 0 ? body : body.slice(0, more);
        args = more < 0 ? null : callArgs(body.slice(more + 1));
      }
      const label = S + " B " + (text === DOC_PRETTY ? "pretty" : "compact");
      assert.ok(got === text, label + ": the agent holds the whole document, byte for byte, after " + calls + " calls (" + Buffer.byteLength(got) + " B put together)");
      assert.ok(calls <= Math.ceil(S / OUTPUT_CAP) + 1 && calls <= 2, label + ": " + calls + " calls");
      assert.ok(bytes <= S + calls * 512, label + ": " + bytes + " reply bytes for the document");
    }
  });

  // D-0027-LOSTBET-1 (ADR-0027 D3, RC4, FR5, AC4): the hook remembers a lost bet for the rest of the session. A lost bet
  // is (b) a ranged Read of a file after its full Read was replaced in the same session, or (a) ctx_search page-ins on a
  // replaced source that reach 50% or more of its bytes. Then a later output with the same tool key (Read: the path,
  // Bash: the command, MCP: server + tool) passes whole up to OUTPUT_CAP. Another key, a new session, an output over
  // OUTPUT_CAP (ADR-0008) and the first output after a compaction are replaced as before.
  // Repro on main e84bc8fc and npm 2.2.2 (tickets r92-9002): the second full Read of F in S1 was replaced again.
  const lostBetSession = () => "s-lostbet-" + Math.random().toString(36).slice(2);
  function readPost(sessionId, filePath, content, range = {}) {
    const n = content.split("\n").length;
    return { session_id: sessionId, cwd: repo, hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: filePath, ...range },
      tool_use_id: "toolu_lb" + Math.random().toString(36).slice(2), tool_response: { type: "text", file: { filePath, content, numLines: n, startLine: 1, totalLines: n } } };
  }
  async function readOut(sessionId, filePath, content, range) {
    return parsed(await handleHook("claude-code", readPost(sessionId, filePath, content, range), env));
  }

  test("D-0027-LOSTBET-1 (AC4 case b): after a ranged Read follows a replaced full Read of F, the next full Read of F in the session passes whole", async () => {
    const content = bigText(REPLACE_TRIGGER_BYTES * 2);
    assert.ok(Buffer.byteLength(content) > REPLACE_TRIGGER_BYTES && Buffer.byteLength(content) <= OUTPUT_CAP);
    const F = join(repo, "lostbet-f.ts");
    const G = join(repo, "lostbet-g.ts");
    const S1 = lostBetSession();
    assert.equal(typeof (await readOut(S1, F, content)).updatedToolOutput, "object", "the first full Read of F is a bet: replaced");
    assert.equal(await readOut(S1, F, content, { offset: 120, limit: 40 }), null, "the ranged Read of F reaches the model whole (D-R41-READ-OFFSET-1)");
    assert.equal(await readOut(S1, F, content), null, "the bet on F was lost in S1: the next full Read of F passes whole");
    assert.equal(typeof (await readOut(S1, G, content)).updatedToolOutput, "object", "a full Read of another file G in S1 is still replaced");
    assert.equal(typeof (await readOut(lostBetSession(), F, content)).updatedToolOutput, "object", "in a new session F is replaced again");
  });

  test("D-0027-LOSTBET-1 (AC4): after a lost bet, a full Read over OUTPUT_CAP is still replaced (ADR-0008)", async () => {
    const content = bigText(OUTPUT_CAP * 2);
    const F = join(repo, "lostbet-big.ts");
    const S1 = lostBetSession();
    assert.equal(typeof (await readOut(S1, F, content)).updatedToolOutput, "object");
    assert.equal(await readOut(S1, F, content, { offset: 1, limit: 2000 }), null);
    assert.equal(typeof (await readOut(S1, F, content)).updatedToolOutput, "object", "over OUTPUT_CAP the full Read stays replaced");
  });

  test("D-0027-LOSTBET-1 (AC4): a compaction clears the lost-bet marks of the session", async () => {
    const content = bigText(REPLACE_TRIGGER_BYTES * 2);
    const F = join(repo, "lostbet-compact.ts");
    const S1 = lostBetSession();
    assert.equal(typeof (await readOut(S1, F, content)).updatedToolOutput, "object");
    assert.equal(await readOut(S1, F, content, { offset: 10, limit: 20 }), null);
    assert.equal(await readOut(S1, F, content), null, "the lost bet on F holds before the compaction");
    await handleHook("claude-code", { session_id: S1, cwd: repo, hook_event_name: "PreCompact", trigger: "auto" }, env);
    await handleHook("claude-code", { session_id: S1, cwd: repo, hook_event_name: "SessionStart", source: "compact" }, env);
    assert.equal(typeof (await readOut(S1, F, content)).updatedToolOutput, "object", "after the compaction the full Read of F is a bet again");
  });

  test("D-0027-LOSTBET-1 (AC4 case a): a ctx_search page-in of 50% or more of a replaced MCP or Bash output marks its tool key", async () => {
    const doc = JSON.stringify({ kind: "document", records: DOC_RECORDS.slice(0, 30) });
    const log = bigText(REPLACE_TRIGGER_BYTES * 2);
    for (const s of [doc, log]) assert.ok(Buffer.byteLength(s) > REPLACE_TRIGGER_BYTES && Buffer.byteLength(s) <= OUTPUT_CAP);
    const mcp = (sessionId, tool) => ({ session_id: sessionId, cwd: repo, hook_event_name: "PostToolUse", tool_name: tool, tool_input: {},
      tool_use_id: "toolu_lbm" + Math.random().toString(36).slice(2), tool_response: [{ type: "text", text: doc }] });
    const bash = (sessionId, command) => ({ session_id: sessionId, cwd: repo, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command },
      tool_use_id: "toolu_lbb" + Math.random().toString(36).slice(2), tool_response: { stdout: log, stderr: "", interrupted: false, isImage: false } });
    const pointerText = (out) => (Array.isArray(out.updatedToolOutput) ? out.updatedToolOutput[0].text : replacedText(out.updatedToolOutput));
    const cases = [
      { name: "MCP", same: (sid) => mcp(sid, "mcp__lostbet__get_document"), other: (sid) => mcp(sid, "mcp__lostbet__list_documents") },
      { name: "Bash", same: (sid) => bash(sid, "make lostbet-build"), other: (sid) => bash(sid, "make lostbet-check") },
    ];
    for (const c of cases) {
      const S1 = lostBetSession();
      const first = parsed(await handleHook("claude-code", c.same(S1), env));
      assert.notEqual(first, null, c.name + ": the first output is a bet: replaced");
      const pointer = pointerText(first).split("\n").find((l) => l.includes(CCP + "ctx_search({"));
      assert.ok(pointer !== undefined, c.name + ": the stub names the ctx_search call");
      const ctx = { project: resolveProject("claude-code", { env, argv: [], cwd: repo }), sessionId: S1, turn: 2, signal: new AbortController().signal };
      let args = callArgs(pointer);
      let paged = 0;
      for (let calls = 0; args !== null && calls < 4; calls++) {
        const r = await ctxSearch.handler(args, ctx);
        assert.equal(r.isError, false, r.text.slice(0, 300));
        const more = r.text.lastIndexOf("\nMore: ");
        paged += Buffer.byteLength(r.text.slice(r.text.indexOf("\n") + 1, more < 0 ? undefined : more));
        args = more < 0 ? null : callArgs(r.text.slice(more + 1));
      }
      const size = Buffer.byteLength(c.name === "MCP" ? doc : log);
      assert.ok(paged * 2 >= size, c.name + ": the page-in reached " + paged + " of " + size + " B, a lost bet");
      assert.equal(parsed(await handleHook("claude-code", c.same(S1), env)), null, c.name + ": the bet on this key was lost in S1: the next output passes whole");
      assert.notEqual(parsed(await handleHook("claude-code", c.other(S1), env)), null, c.name + ": another key in S1 is still replaced");
      assert.notEqual(parsed(await handleHook("claude-code", c.same(lostBetSession()), env)), null, c.name + ": in a new session the key is replaced again");
    }
  });

  // #1507 (@dennisme, ADR-0027 D3 and FR5 "the tool key or file is marked", D-0027-LOSTBET-1 case a, D-1480-STUB-READ-1):
  // a whole Read is replaced, the agent calls the one read-back the stub names (queries:[""] in order), gets 100% of the
  // file, and the bet on that file is lost in the session. The next whole Read of the same file passes whole, on every
  // replace host and path shape: claude-code absolute (short, and past the 80-char label cut), pi and omp relative to
  // the cwd, opencode filePath, copilot-cli view. The lost-bet key is the read path resolved against the cwd, the same
  // key case b writes. The stub bytes stay: the path never enters the stub or its budget.
  // Repro on npm 2.2.18 and main d3cd0761 (tickets r136-1507): every host cut the second whole Read again, because the
  // source label of a read is "<Tool>:#<call id>" with no path, so the ordered read had no key to mark.
  test("#1507 D-0027-LOSTBET-1 (AC4 case a): an ordered ctx_search read-back of a replaced whole Read marks its file on every replace host", async () => {
    const content = bigText(REPLACE_TRIGGER_BYTES * 2);
    assert.ok(Buffer.byteLength(content) > REPLACE_TRIGGER_BYTES && Buffer.byteLength(content) <= OUTPUT_CAP);
    const deep = join(repo, "lb1507", "a-directory-name-long-enough", "to-pass-the-source-label-cut");
    mkdirSync(deep, { recursive: true });
    const longAbs = join(deep, "lostbet-1507-long.ts");
    assert.ok(("Read:" + longAbs).length > 80, "the path is past the label cut: " + longAbs.length);
    const id = () => Math.random().toString(36).slice(2, 10);
    const n = content.split("\n").length;
    const cases = [
      { agent: "claude-code", name: "claude-code short", file: "lb1507-cc.ts", raw: (sid, f) => ({ session_id: sid, cwd: repo, hook_event_name: "PostToolUse", tool_name: "Read",
        tool_input: { file_path: join(repo, f) }, tool_use_id: "toolu_" + id(), tool_response: { type: "text", file: { filePath: join(repo, f), content, numLines: n, startLine: 1, totalLines: n } } }) },
      { agent: "claude-code", name: "claude-code long", file: longAbs.slice(repo.length + 1), raw: (sid, f) => ({ session_id: sid, cwd: repo, hook_event_name: "PostToolUse", tool_name: "Read",
        tool_input: { file_path: join(repo, f) }, tool_use_id: "toolu_" + id(), tool_response: { type: "text", file: { filePath: join(repo, f), content, numLines: n, startLine: 1, totalLines: n } } }) },
      { agent: "pi", name: "pi relative", file: "lb1507-pi.ts", raw: (sid, f) => ({ type: "tool_result", sessionId: sid, cwd: repo, toolName: "read", toolCallId: "functions.read:" + id(),
        input: { path: f }, content: [{ type: "text", text: content }], isError: false }) },
      { agent: "omp", name: "omp relative", file: "lb1507-omp.ts", raw: (sid, f) => ({ type: "tool_result", sessionId: sid, cwd: repo, toolName: "read", toolCallId: "c" + id(),
        input: { path: f, i: "Reading the file" }, content: [{ type: "text", text: content }], isError: false }) },
      { agent: "opencode", name: "opencode filePath", file: "lb1507-oc.ts", raw: (sid, f) => ({ type: "execute.after", sessionID: sid, directory: repo, tool: "read",
        args: { filePath: join(repo, f) }, callID: "call_" + id(), output: content }) },
      { agent: "copilot-cli", name: "copilot-cli view", file: "lb1507-cp.ts", raw: (sid, f) => ({ hookEventName: "postToolUse", sessionId: sid, timestamp: 1, cwd: repo,
        toolName: "view", toolArgs: { path: join(repo, f) }, toolResult: { resultType: "success", textResultForLlm: content } }) },
    ];
    // The handle line is a string somewhere in the host's reply (JSON, or the text itself on opencode, pi and omp).
    const pointer = (v) => typeof v === "string" ? (v.includes("ctx_search({") ? v.split("\n").find((l) => l.includes("ctx_search({")) : null)
      : v && typeof v === "object" ? Object.values(v).map(pointer).find((x) => x !== null) ?? null : null;
    const stubOf = (out, file) => {
      assert.equal(out.exitCode, 0);
      if (out.stdout === "") return null;
      let reply;
      try { reply = JSON.parse(out.stdout); } catch { reply = out.stdout; }
      const line = pointer(reply);
      // The stub with the file path (the host may echo it, e.g. claude-code file.filePath) and the source id written
      // as fixed marks, so two reads of one content with paths of other lengths compare byte for byte.
      const at = line === null ? -1 : line.indexOf("source:") + 8;
      const src = at < 0 ? "" : line.slice(at, line.indexOf('"', at));
      let flat = out.stdout;
      for (const p of [JSON.stringify(join(repo, file)).slice(1, -1), join(repo, file), file]) flat = flat.split(p).join("<F>");
      for (const [a, b] of [['\\"' + src + '\\"', '\\"<S>\\"'], ['"' + src + '"', '"<S>"'], [" " + src + " ", " <S> "]]) flat = flat.split(a).join(b);
      return { bytes: Buffer.byteLength(out.stdout), flat, line };
    };
    const longer = (file) => {
      const cut = Math.max(file.lastIndexOf("/"), file.lastIndexOf(sep)) + 1;
      return file.slice(0, cut) + "a-longer-file-name-" + file.slice(cut);
    };
    const got = {};
    for (const c of cases) {
      writeFileSync(join(repo, c.file), content);
      writeFileSync(join(repo, longer(c.file)), content);
      const S1 = lostBetSession();
      const first = stubOf(await handleHook(c.agent, c.raw(S1, c.file), env), c.file);
      assert.ok(first !== null && first.line !== null, c.name + ": the first whole read is a bet: replaced with the read-back call");
      assert.ok(first.bytes < Buffer.byteLength(content), c.name + ": savings stay: the stub is smaller than the file");
      assert.ok(first.line.includes('ctx_search({queries:[""], source:'), c.name + ": the stub names the ordered read: " + first.line);
      const project = resolveProject(c.agent, { env, argv: [], cwd: repo, piCwd: c.agent === "pi" || c.agent === "omp" ? repo : undefined });
      const ctx = { project, sessionId: S1, turn: 2, signal: new AbortController().signal };
      let args = callArgs(first.line);
      let paged = 0;
      for (let calls = 0; args !== null && calls < 4; calls++) {
        const r = await ctxSearch.handler(args, ctx);
        assert.equal(r.isError, false, r.text.slice(0, 300));
        assert.ok(r.text.startsWith("Source "), c.name + ": the read-back is the ordered read: " + r.text.slice(0, 200));
        const more = r.text.lastIndexOf("\nMore: ");
        paged += Buffer.byteLength(r.text.slice(r.text.indexOf("\n") + 1, more < 0 ? undefined : more));
        args = more < 0 ? null : callArgs(r.text.slice(more + 1));
      }
      assert.ok(paged * 2 >= Buffer.byteLength(content), c.name + ": the read-back reached " + paged + " B, a lost bet");
      const second = stubOf(await handleHook(c.agent, c.raw(S1, c.file), env), c.file);
      got[c.name] = second === null ? "whole" : "cut " + second.bytes + " B";
      assert.notEqual(stubOf(await handleHook(c.agent, c.raw(lostBetSession(), c.file), env), c.file), null, c.name + ": in a new session the file is replaced again");
      // The stub does not grow with the path: a read of the same content under a longer name, in a new session, gives
      // the same stub once the path itself is written <F>. A path in the label or its budget would show here.
      const other = stubOf(await handleHook(c.agent, c.raw(lostBetSession(), longer(c.file)), env), longer(c.file));
      assert.ok(other !== null, c.name + ": the longer name is replaced");
      assert.equal(other.flat, first.flat, c.name + ": the stub bytes stay, whatever the path length");
    }
    assert.deepEqual(got, Object.fromEntries(cases.map((c) => [c.name, "whole"])), "the bet on each file was lost in S1: the next whole read passes whole");
  });

  // D-1402-PLUGIN-CALL-1 (#1402): a plugin mod's $.mcp.call gets a toolu_plugin_ id from the host, and its result goes
  // back to the mod only, never to the model. The mod gets the output whole (it may JSON.parse it); the text is indexed.
  test("D-1402-PLUGIN-CALL-1: a large MCP result of a plugin call (toolu_plugin_) reaches the mod whole and is indexed", async () => {
    const rows = Array.from({ length: 120 }, (_, i) => ({ id: i, title: "needle target werk " + i, body: "x".repeat(40) }));
    const text = JSON.stringify({ items: rows });
    assert.ok(Buffer.byteLength(text) > REPLACE_TRIGGER_BYTES);
    const p = cc({ hook_event_name: "PostToolUse", tool_name: "mcp__lazi__meine_werke_liste", tool_input: {},
      tool_use_id: "toolu_plugin_b25e726b9ce6495b9be4eb7224a5e1b1", tool_response: [{ type: "text", text }] });
    const out = await handleHook("claude-code", p, env);
    assert.deepEqual(out, { stdout: "", exitCode: 0 }, "the plugin call got a replace: " + out.stdout.slice(0, 200));
    const src = await waitRows("SELECT label FROM sources WHERE session_id = ?", [p.session_id], 1);
    assert.equal(src.length, 1, "the plugin call output is indexed");
    assert.ok(src[0].label.includes("toolu_plugin_b25e726b9ce6495b9be4eb7224a5e1b1"), src[0].label);
  });

  test("D-1402-PLUGIN-CALL-1: the same MCP result of a model call (toolu_01) is still replaced", async () => {
    const rows = Array.from({ length: 120 }, (_, i) => ({ id: i, title: "needle target werk " + i, body: "x".repeat(40) }));
    const text = JSON.stringify({ items: rows });
    const p = cc({ hook_event_name: "PostToolUse", tool_name: "mcp__lazi__meine_werke_liste", tool_input: {},
      tool_use_id: "toolu_01AbCdEf", tool_response: [{ type: "text", text }] });
    const out = parsed(await handleHook("claude-code", p, env));
    assert.ok(Array.isArray(out.updatedToolOutput) && out.updatedToolOutput[0].type === "text");
    assert.ok(Buffer.byteLength(out.updatedToolOutput[0].text) < Buffer.byteLength(text), "the model call is replaced");
  });

  // D-1471-SCRIPT-CALL-1 (#1471, #1418): in Code Mode a script calls tools, and the host gives each such call an id that
  // starts with repl_ or toolu_cc_ (Claude Code 2.1.331 binary: function Dmt(_){return _.startsWith("repl_")||
  // _.startsWith("toolu_cc_")}). The result goes back to the script, not to the model, so the script gets it whole and
  // the text is indexed. Payload: the issue's repro, Bash `seq 1 3000` (13893 B), and Read, Grep and MCP shapes.
  const SEQ_3000 = Array.from({ length: 3000 }, (_, i) => String(i + 1)).join("\n") + "\n";
  function scriptCallPosts(id) {
    const n = SEQ_3000.split("\n").length;
    return {
      Bash: cc({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "seq 1 3000" }, tool_use_id: id,
        tool_response: { stdout: SEQ_3000, stderr: "", interrupted: false, isImage: false } }),
      Read: cc({ hook_event_name: "PostToolUse", tool_name: "Read", tool_input: { file_path: "/proj/mid.txt" }, tool_use_id: id,
        tool_response: { type: "text", file: { filePath: "/proj/mid.txt", content: SEQ_3000, numLines: n, startLine: 1, totalLines: n } } }),
      Grep: cc({ hook_event_name: "PostToolUse", tool_name: "Grep", tool_input: { pattern: "0" }, tool_use_id: id,
        tool_response: { mode: "content", numFiles: 1, filenames: [], content: SEQ_3000, numLines: n } }),
      MCP: cc({ hook_event_name: "PostToolUse", tool_name: "mcp__tix__list", tool_input: {}, tool_use_id: id,
        tool_response: [{ type: "text", text: SEQ_3000 }] }),
    };
  }

  test("D-1471-SCRIPT-CALL-1: a Code Mode script call (repl_, toolu_cc_) gets its large Bash, Read, Grep and MCP result whole, and it is indexed", async () => {
    assert.equal(Buffer.byteLength(SEQ_3000), 13893, "the issue's seq 1 3000 output");
    assert.ok(Buffer.byteLength(SEQ_3000) > REPLACE_TRIGGER_BYTES);
    for (const id of ["repl_89caaca3-5d1e-4c2b-9f0a-1b2c3d4e5f60", "toolu_cc_6710359f2a7b4c8d"]) {
      for (const [name, p] of Object.entries(scriptCallPosts(id))) {
        const out = await handleHook("claude-code", p, env);
        assert.deepEqual(out, { stdout: "", exitCode: 0 }, name + " " + id + ": the script got a replace: " + out.stdout.slice(0, 160));
        const src = await waitRows("SELECT label FROM sources WHERE session_id = ?", [p.session_id], 1);
        assert.equal(src.length, 1, name + " " + id + ": the script call output is indexed");
        assert.ok(src[0].label.includes(id), src[0].label);
      }
    }
  });

  test("D-1471-SCRIPT-CALL-1: the model's own call (toolu_01) of the same outputs is still replaced", async () => {
    for (const [name, p] of Object.entries(scriptCallPosts("toolu_01AbCdEf"))) {
      const out = parsed(await handleHook("claude-code", p, env));
      assert.notEqual(out, null, name + ": the model call is replaced");
      assert.ok(Buffer.byteLength(JSON.stringify(out.updatedToolOutput)) < Buffer.byteLength(SEQ_3000), name + ": the replace is smaller");
    }
  });

  // D-1471-SCRIPT-CALL-2 (#1418 side note): a script's own Read of a large file (for example an output the host saved
  // to a file) returns to the script too, so it is not denied. The model's own Read of the same file still is.
  test("D-1471-SCRIPT-CALL-2: PreToolUse Read of a large file from a script (repl_, toolu_cc_) is allowed; the model's Read (toolu_) is denied", async () => {
    const big = join(repo, "script-read.log");
    writeFileSync(big, "y".repeat(OUTPUT_CAP * 2));
    const pre = (id) => cc({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: big }, tool_use_id: id });
    for (const id of ["repl_d6a94406-1111-2222-3333-444455556666", "toolu_cc_d6a94406"]) {
      const out = await handleHook("claude-code", pre(id), env);
      assert.deepEqual(out, { stdout: "", exitCode: 0 }, id + ": the script's Read was denied: " + out.stdout.slice(0, 160));
    }
    const d = parsed(await handleHook("claude-code", pre("toolu_01Model"), env));
    assert.equal(d.permissionDecision, "deny", "the model's Read is still denied");
  });

  test("D-M7-RR-1: rows with no replace (codex, qwen) keep their one path: large PostToolUse is the empty allow", async () => {
    for (const agent of ["codex", "qwen"]) {
      const p = mainBashPost(bigText(40000));
      const out = await handleHook(agent, p, env);
      assert.deepEqual(out, { stdout: "", exitCode: 0 }, agent);
      await new Promise((r) => setTimeout(r, 50));
      assert.equal(query("SELECT 1 FROM sources WHERE session_id = ?", p.session_id).length, 0, agent + ": nothing indexed");
    }
  });

  // D-1666-CODEX-REPLACE-1 (#1666): the lines Codex 0.180.0 has in its transcript when the PostToolUse hook runs.
  let codexRun = 0;
  const codexPost = (lines, over = {}) => {
    const file = join(root, `rollout-1666-${codexRun += 1}.jsonl`);
    writeFileSync(file, lines.map((l) => JSON.stringify(l) + "\n").join(""));
    return { ...mainBashPost("x"), tool_response: "Warning: truncated output (original token count: 27224)\nTotal output lines: 20000\n\n" + bigText(40000), tool_use_id: "call_1666", transcript_path: file, ...over };
  };
  const modelCall = (id) => ({ type: "response_item", payload: { type: "function_call", id: "fc_1", name: "exec_command", arguments: "{}", call_id: id } });
  const runDone = (id, exit_code) => ({ type: "event_msg", payload: { type: "item_completed", item: { type: "CommandExecution", id, status: "failed", aggregated_output: "z".repeat(70000), ...(exit_code === undefined ? {} : { exit_code }) } } });
  const CODEX_EMPTY = { stdout: "", exitCode: 0 };

  test("#1666: a large shell output of the model's own Codex call is replaced; the exit code and Codex's cut notice stay, the text is stored", async () => {
    const p = codexPost([modelCall("call_other"), modelCall("call_1666"), runDone("call_other", 0), runDone("call_1666", 3), runDone("call_later", 0)]);
    const out = JSON.parse((await handleHook("codex", p, env)).stdout);
    assert.deepEqual(Object.keys(out).sort(), ["decision", "reason"]);
    assert.equal(out.decision, "block"); // Codex docs, PostToolUse: the reason takes the place of the tool result
    assert.ok(out.reason.startsWith("Process exited with code 3\nWarning: truncated output (original token count: 27224)\n"), out.reason.slice(0, 200));
    assert.match(out.reason, /mcp__context_mode__ctx_search\(/);
    assert.ok(Buffer.byteLength(out.reason) < REPLACE_TRIGGER_BYTES, "size " + Buffer.byteLength(out.reason));
    const rows = await waitRows("SELECT bytes, returned_bytes FROM events WHERE session_id = ?", [p.session_id], 1);
    assert.deepEqual(rows.map((r) => ({ ...r })), [{ bytes: Buffer.byteLength(p.tool_response), returned_bytes: Buffer.byteLength(out.reason) }]);
    assert.equal(query("SELECT 1 FROM sources WHERE session_id = ?", p.session_id).length, 1, "the whole text is stored");
  });

  test("#1666: a Codex output stays whole when it goes to a script, when its exit code is not known, or for a subagent", async () => {
    const both = [modelCall("call_1666"), runDone("call_1666", 0)];
    const cases = {
      "code mode: the script made the call": codexPost([modelCall("call_script"), runDone("exec-1666", 0)], { tool_use_id: "exec-1666" }),
      "no exit code in the transcript": codexPost([modelCall("call_1666"), runDone("call_1666")]),
      "no finished run in the transcript": codexPost([modelCall("call_1666")]),
      "a tool output that quotes both lines": codexPost([{ type: "response_item", payload: { type: "function_call_output", call_id: "call_x", output: both.map((l) => JSON.stringify(l)).join("\n") } }]),
      "no transcript": codexPost(both, { transcript_path: null }),
      "a transcript that is gone": codexPost(both, { transcript_path: join(root, "gone-1666.jsonl") }),
      "a subagent": codexPost(both, { agent_id: "sub-1666" }),
    };
    for (const [name, p] of Object.entries(cases)) {
      assert.deepEqual(await handleHook("codex", p, env), CODEX_EMPTY, name);
      const rows = await waitRows("SELECT bytes, returned_bytes FROM events WHERE session_id = ?", [p.session_id], 1);
      assert.equal(rows[0].returned_bytes, rows[0].bytes, name + ": the row says the model got it whole");
    }
    const small = codexPost(both, { tool_response: "x".repeat(REPLACE_TRIGGER_BYTES) });
    assert.deepEqual(await handleHook("codex", small, env), CODEX_EMPTY, "at the trigger size");
  });

  test("D-M7-RR-1: main-agent PreToolUse curl on claude-code is allowed (replace takes over); codex still denies", async () => {
    const p = cc({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "curl -s https://x.io/a.json" } });
    assert.deepEqual(await handleHook("claude-code", p, env), { stdout: "", exitCode: 0 });
    const c = parsed(await handleHook("codex", p, env));
    assert.equal(c.permissionDecision, "deny");
  });

  // D-CC-PWSH-1 (#1212): Claude Code 2.1.274 names its Windows shell tool "PowerShell" (binary: var Gt="PowerShell",
  // input {command: "The PowerShell command to execute", timeout?, description?, run_in_background?}). It is routed like Bash.
  test("D-CC-PWSH-1 (#1212): claude-code PowerShell PreToolUse is decided like Bash (subagent curl deny, bounded read allowed)", async () => {
    const sub = { hook_event_name: "PreToolUse", agent_id: "sub-ps", tool_name: "PowerShell" };
    for (const cmd of ["curl https://example.com/data", "Invoke-WebRequest https://example.com/data"]) {
      const ps = parsed(await handleHook("claude-code", cc({ ...sub, tool_input: { command: cmd } }), env));
      const bash = parsed(await handleHook("claude-code", cc({ ...sub, tool_name: "Bash", tool_input: { command: cmd } }), env));
      assert.deepEqual(ps, bash, cmd);
    }
    const curl = parsed(await handleHook("claude-code", cc({ ...sub, tool_input: { command: "curl https://example.com/data" } }), env));
    assert.equal(curl.permissionDecision, "deny");
    assert.ok(curl.permissionDecisionReason.includes(CCP + "ctx_execute"), curl.permissionDecisionReason);
    assert.deepEqual(await handleHook("claude-code", cc({ hook_event_name: "PreToolUse", tool_name: "PowerShell", tool_input: { command: "Get-Content big.log -TotalCount 2" } }), env), { stdout: "", exitCode: 0 });
  });
  test("D-CC-PWSH-1 (#1212): claude-code main-agent PowerShell over OUTPUT_CAP is replaced in the shell output shape", async () => {
    const text = bigText(40000);
    const p = cc({ hook_event_name: "PostToolUse", tool_name: "PowerShell", tool_input: { command: "Get-Content big.log", description: "needle target" }, tool_use_id: "toolu_ps" + Math.random().toString(36).slice(2), tool_response: { stdout: text, stderr: "", interrupted: false } });
    const out = parsed(await handleHook("claude-code", p, env));
    // Claude Code checks updatedToolOutput against the PowerShell output schema {stdout, stderr, interrupted} (D-M7-SV-1).
    assert.equal(typeof out.updatedToolOutput, "object", "a bare string is dropped by Claude Code");
    const replaced = replacedText(out.updatedToolOutput);
    assert.ok(Buffer.byteLength(replaced) < Buffer.byteLength(text));
    assert.ok(replaced.includes("needle target"));
  });

  test("D-M7-RR-1: user policy deny and Read deny unchanged on claude-code", async () => {
    mkdirSync(join(repo, ".claude"), { recursive: true });
    const settings = join(repo, ".claude", "settings.json");
    const had = existsSync(settings) ? readFileSync(settings, "utf8") : null;
    writeFileSync(settings, JSON.stringify({ permissions: { deny: ["Bash(rm -rf:*)"] } }));
    try {
      const d = parsed(await handleHook("claude-code", cc({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "rm -rf build" } }), env));
      assert.equal(d.permissionDecision, "deny");
      assert.ok(d.permissionDecisionReason.includes("Bash(rm -rf:*)"));
    } finally {
      if (had === null) rmSync(settings); else writeFileSync(settings, had);
    }
    const big = join(repo, "big-read.log");
    writeFileSync(big, "x".repeat(OUTPUT_CAP * 4));
    const r = parsed(await handleHook("claude-code", cc({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: big } }), env));
    assert.equal(r.permissionDecision, "deny");
  });

  test("D-M7-SV-2: the replace return budget is at most 512 bytes, a constant of its own under OUTPUT_CAP; a 16K output keeps the intent chunk", async () => {
    assert.ok(REPLACE_RETURN_BYTES <= 512, "D-M7-SV-3 pins the exact value");
    assert.ok(REPLACE_RETURN_BYTES < OUTPUT_CAP && REPLACE_RETURN_BYTES >= 2 * REPLACE_CHUNK_BYTES, "at least two whole chunks fit");
    const text = bigText(16000);
    const out = parsed(await handleHook("claude-code", mainBashPost(text), env));
    const replaced = replacedText(out.updatedToolOutput);
    const more = replaced.lastIndexOf("\nCut, ");
    assert.ok(more > 0, "the more line names ctx_search");
    assert.ok(Buffer.byteLength(replaced.slice(0, more)) <= 512);
    assert.ok(replaced.includes("needle target"));
  });

  test("D-M7-SV-3: return budget 96 and chunk cap 48; two whole chunks fit; a 16K output keeps the intent line and drops no byte", async () => {
    assert.equal(REPLACE_RETURN_BYTES, 96);
    assert.equal(REPLACE_CHUNK_BYTES, 48);
    assert.ok(REPLACE_RETURN_BYTES >= 2 * REPLACE_CHUNK_BYTES, "at least two whole chunks fit");
    const text = bigText(16000);
    const out = parsed(await handleHook("claude-code", mainBashPost(text), env));
    const replaced = replacedText(out.updatedToolOutput);
    const more = replaced.lastIndexOf("\nCut, ");
    assert.ok(more > 0, "the more line names ctx_search");
    assert.ok(Buffer.byteLength(replaced.slice(0, more)) <= 96);
    assert.ok(replaced.includes("needle target"));
    const chunks = chunkText(text, "text", REPLACE_CHUNK_BYTES);
    for (const c of chunks) assert.ok(c.bytes <= 48);
    assert.equal(chunks.reduce((n, c) => n + c.bytes, 0) + 1, Buffer.byteLength(text), "only the final newline is not a chunk byte");
    const fail = "FAIL suite/gamma/case_1234_abc123 (12ms) expected 3 got 4\n";
    const log = bigText(8000) + fail + bigText(2000);
    assert.ok(chunkText(log, "text", REPLACE_CHUNK_BYTES).some((c) => c.text.includes("FAIL suite/gamma/case_1234_abc123")), "a test id stays in one chunk");
  });

  // D-M7-SV-5: the replace ranks chunks by the tool intent OR the words of the session's last user prompt,
  // so a cat whose command names no content term still returns the line the user asked for.
  test("D-M7-SV-5: the replace selection also ranks by the last user prompt; budget, more line and indexing unchanged", async () => {
    const p = cc({ hook_event_name: "UserPromptSubmit", prompt: 'Run cat on data/part1.txt. Find the line starting with SECRET-1 and read the value after "value=".' });
    await handleHook("claude-code", p, env);
    await waitRows("SELECT 1 FROM events WHERE session_id = ? AND kind = 'prompt'", [p.session_id], 1);
    const text = bigText(8000) + "SECRET-1 value=qz7k2m9x\n" + bigText(8000);
    const post = { ...mainBashPost(text, ""), session_id: p.session_id };
    post.tool_input = { command: "cat data/part1.txt" };
    const out = parsed(await handleHook("claude-code", post, env));
    const replaced = replacedText(out.updatedToolOutput);
    const more = replaced.lastIndexOf("\nCut, ");
    assert.ok(more > 0, "the more line names ctx_search");
    assert.ok(Buffer.byteLength(replaced.slice(0, more)) <= REPLACE_RETURN_BYTES);
    assert.ok(replaced.includes("SECRET-1 value=qz7k2m9x"), "the prompt term selects the asked-for line");
    assert.ok(replaced.slice(more).includes(JSON.stringify("cat data/part1.txt")), "the more line keeps the tool intent");
    // No prompt in the session: the selection is the tool intent alone, as before.
    const q = mainBashPost(text, "");
    q.tool_input = { command: "cat data/part1.txt" };
    const alone = replacedText(parsed(await handleHook("claude-code", q, env)).updatedToolOutput);
    assert.equal(alone.includes("SECRET-1 value=qz7k2m9x"), false, "without a prompt the newest chunks win, as before");
  });

  // D-M2-SHAPE-2: the host persisted the whole output; the hook gets a head only. Dispatch reads the whole file.
  test("D-M2-SHAPE-2: a persisted Bash output is indexed and shaped whole; an unreadable file keeps the head", async () => {
    const lines = Array.from({ length: 1500 }, (_, i) => (i === 900 ? "SECRET-2 value=late9x7q" : "row " + i + " a" + i + " b" + i));
    const full = lines.join("\n") + "\n";
    const head = lines.slice(0, 600).join("\n") + "\n";
    const u = cc({ hook_event_name: "UserPromptSubmit", prompt: "Run cat on data/part2.txt. Find the line starting with SECRET-2." });
    // D-SEC-PERSIST-1: the host keeps it at <claude dir>/projects/<project>/<session>/tool-results/<file>.
    const dir = join(root, ".claude", "projects", "-repo", u.session_id, "tool-results");
    mkdirSync(dir, { recursive: true });
    try {
      const file = join(dir, "out.txt");
      writeFileSync(file, full);
      await handleHook("claude-code", u, env);
      await waitRows("SELECT 1 FROM events WHERE session_id = ? AND kind = 'prompt'", [u.session_id], 1);
      const p = { ...mainBashPost(head, ""), session_id: u.session_id };
      p.tool_input = { command: "cat data/part2.txt" };
      p.tool_response = { stdout: head, stderr: "", interrupted: false, persistedOutputPath: file, persistedOutputSize: Buffer.byteLength(full) };
      const replaced = replacedText(parsed(await handleHook("claude-code", p, env)).updatedToolOutput);
      assert.ok(replaced.includes("SECRET-2 value=late9x7q"), "the line past the head comes back: " + replaced);
      const src = await waitRows("SELECT bytes_total FROM sources WHERE session_id = ?", [p.session_id], 1);
      assert.ok(src[0].bytes_total >= Buffer.byteLength(full) - 1, "the whole file is indexed");
      // D-CC-POINTER-6 (#1406): the pointer names the file the host persisted, so the agent can Read it in ranges.
      assert.ok(replaced.includes(PERSISTED_FILE_LINE(file)), "D-CC-POINTER-6: the pointer names the persisted file: " + replaced);
      assert.ok(Buffer.byteLength(replaced) < Buffer.byteLength(full) / 10, "D-CC-POINTER-6: the replace stays small, the file is not inlined");
      const q = mainBashPost(head, "");
      q.tool_input = { command: "cat data/part2.txt" };
      q.tool_response = { stdout: head, stderr: "", interrupted: false, persistedOutputPath: join(dir, "none.txt"), persistedOutputSize: Buffer.byteLength(full) };
      const out = replacedText(parsed(await handleHook("claude-code", q, env)).updatedToolOutput);
      assert.equal(out.includes("late9x7q"), false, "unreadable file: the head only");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // D-SEC-PERSIST-1: the hook reads a persisted output only from the host's own tool-results dir for this
  // session, and only up to PERSISTED_OUTPUT_MAX_BYTES; any other path keeps the head the host sent.
  test("D-SEC-PERSIST-1: a persisted path outside this session's tool-results dir is not read", async () => {
    const head = Array.from({ length: 600 }, (_, i) => "row " + i + " a" + i + " b" + i).join("\n") + "\n";
    const secret = head + "SECRET-3 value=k8w2p0zq\n";
    const u = cc({ hook_event_name: "UserPromptSubmit", prompt: "Run cat on data/part3.txt. Find the line starting with SECRET-3." });
    await handleHook("claude-code", u, env);
    await waitRows("SELECT 1 FROM events WHERE session_id = ? AND kind = 'prompt'", [u.session_id], 1);
    const outside = mkdtempSync(join(tmpdir(), "persist-out-"));
    const projects = join(root, ".claude", "projects", "-repo");
    const other = join(projects, "other-session", "tool-results");
    const mine = join(projects, u.session_id, "tool-results");
    mkdirSync(other, { recursive: true });
    mkdirSync(mine, { recursive: true });
    try {
      writeFileSync(join(outside, "secret.txt"), secret);
      writeFileSync(join(other, "out.txt"), secret);
      symlinkSync(join(outside, "secret.txt"), join(mine, "link.txt"));
      for (const file of [join(outside, "secret.txt"), join(other, "out.txt"), join(mine, "link.txt"), join(mine, "..", "..", "other-session", "tool-results", "out.txt")]) {
        const p = { ...mainBashPost(head, ""), session_id: u.session_id };
        p.tool_input = { command: "cat data/part3.txt" };
        p.tool_response = { stdout: head, stderr: "", interrupted: false, persistedOutputPath: file, persistedOutputSize: Buffer.byteLength(secret) };
        const out = replacedText(parsed(await handleHook("claude-code", p, env)).updatedToolOutput);
        assert.equal(out.includes("k8w2p0zq"), false, "not read: " + file);
        assert.equal(out.includes(file), false, "D-CC-POINTER-6: a refused path is not named: " + file);
      }
      assert.equal(lastHookError(env)?.stage, "persisted-output", "doctor sees the refused path in hook-errors.log");
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  // D-CR3-HANDLE-1 (replaces D-CR2-HANDLE-1): every replacement ends with one handle line: the exact ctx_search
  // call over the stored source by its short id, and the full size. The line counts inside the budget, so a
  // replace is never larger than the 18e4a6cd form (selection within REPLACE_RETURN_BYTES + the more line).
  test("D-CR3-HANDLE-1: golden handle line: short id, exact call, full size, inside the 18e4a6cd byte bound", async () => {
    const { lintPromptText } = await import("../build/prompt-lint.mjs");
    const { moreLine } = await import("../src/core/index/select.ts");
    const text = bigText(40000);
    const p = mainBashPost(text);
    const out = parsed(await handleHook("claude-code", p, env));
    const replaced = replacedText(out.updatedToolOutput);
    const src = query("SELECT id, label, bytes_total FROM sources WHERE session_id = ?", p.session_id);
    assert.equal(src.length, 1);
    const id = "s" + Number(src[0].id).toString(36);
    const nl = replaced.lastIndexOf("\n");
    assert.ok(nl > 0, "a body, then the handle line");
    const intent = p.tool_input.description ?? p.tool_input.command;
    const golden = "Cut, " + Buffer.byteLength(text) + " B. Call " + CCP + "ctx_search({queries:[" + JSON.stringify(intent) + "], source:" + JSON.stringify(id) + "}) ([\"\"] for all)";
    // D-CC-POINTER-2 (#1358): the claude-code line then names the MCP-free search.mjs call; it sits outside the
    // selection budget, so the body is the same as before and the bound grows by the twin only.
    const twin = SEARCH_TWIN_LINE(join(dirname(process.argv[1]), SEARCH_WRAPPER_FILE), id, intent, realpathSync.native(repo));
    assert.equal(replaced.slice(nl + 1), golden + twin);
    assert.equal(replaced.split("\nCut, ").length, 2, "one call line, no second more line: " + replaced);
    for (const r of lintPromptText(golden)) assert.ok(r.ok, r.rule + " " + JSON.stringify(r.matches));
    const bound = REPLACE_RETURN_BYTES + Buffer.byteLength("\n" + moreLine(intent, src[0].label)) + Buffer.byteLength(twin);
    assert.ok(Buffer.byteLength(replaced) <= bound, Buffer.byteLength(replaced) + " > " + bound);
  });

  // #1454 (ADR-0027 line 83 "something is cut | I can see why, and the agent knows how to get the rest"): a 6128 B
  // Bash output read as the one line END6000 plus the call line, so the model took END6000 for the whole output.
  // D-1454-CUT-CUE-1: the handle line opens with a cut cue that names the full size, and the stub is no larger than
  // the D-1439-ORDERED-HANDLE-1 form (savings stay the same or grow).
  test("[#1454] D-1454-CUT-CUE-1: a cut Bash output says it is cut, with the full size, at no extra stub bytes", async () => {
    const lines = Array.from({ length: 127 }, () => "x".repeat(47)).join("\n") + "\nEND6000\n";
    const text = lines + "y".repeat(6128 - Buffer.byteLength(lines));
    assert.equal(Buffer.byteLength(text), 6128);
    const p = mainBashPost(text, "Print test output");
    const replaced = replacedText(parsed(await handleHook("claude-code", p, env)).updatedToolOutput);
    const src = query("SELECT id, label FROM sources WHERE session_id = ?", p.session_id);
    assert.equal(src.length, 1, "the output is stored");
    const id = "s" + Number(src[0].id).toString(36);
    const intent = p.tool_input.description;
    const twin = SEARCH_TWIN_LINE(join(dirname(process.argv[1]), SEARCH_WRAPPER_FILE), id, intent, realpathSync.native(repo));
    const nl = replaced.lastIndexOf("\n");
    const line = replaced.slice(nl + 1);
    assert.ok(line.endsWith(twin), "the twin closes the line: " + line);
    const handle = line.slice(0, line.length - twin.length);
    const call = handle.indexOf(CCP + "ctx_search(");
    assert.ok(call >= 0, "the line names the call: " + handle);
    const cue = handle.slice(0, call);
    assert.ok(cue.startsWith("Cut"), "the line opens with a cut cue, before the call: " + JSON.stringify(handle));
    assert.ok(cue.includes(String(Buffer.byteLength(text)) + " B"), "the cue names the full size: " + JSON.stringify(handle));
    assert.ok(handle.endsWith(' ([""] for all)'), "the ordered read stays named: " + handle);
    // The D-1439-ORDERED-HANDLE-1 line, written out: the stub with the cue is not larger than with that line.
    const before = CCP + "ctx_search({queries:[" + JSON.stringify(intent) + "], source:" + JSON.stringify(id) + "}) (6128 B); queries:[\"\"] is in order.";
    // D-1474-CALL-VERB-1 (#1474): "Call" and the bracketed note keep the line at or under the D-1454 length; it counts inside the
    // selection budget (D-CR3-HANDLE-1), so the stub stays inside the same bound.
    assert.ok(Buffer.byteLength(handle) <= Buffer.byteLength(before), Buffer.byteLength(handle) + " > " + Buffer.byteLength(before) + ": " + handle);
    const { moreLine } = await import("../src/core/index/select.ts");
    const bound = REPLACE_RETURN_BYTES + Buffer.byteLength("\n" + moreLine(intent, src[0].label)) + Buffer.byteLength(twin);
    assert.ok(Buffer.byteLength(replaced) <= bound, "stub bytes do not grow: " + Buffer.byteLength(replaced) + " > " + bound);
    // The unit: the same cue, at no more bytes, with and without the host prefix.
    for (const pre of ["", CCP]) {
      const u = REPLACE_HANDLE_LINE("q", "s1", 6128, pre);
      assert.ok(u.startsWith("Cut") && u.slice(0, u.indexOf(pre + "ctx_search(")).includes("6128 B"), u);
      assert.ok(Buffer.byteLength(u) <= Buffer.byteLength(pre + 'ctx_search({queries:["q"], source:"s1"}) (6128 B); queries:[""] is in order.'), u);
    }
  });

  // #1474 (ADR-0027 FR2, line 83): small local models on pi did not act on "Cut, N B: ctx_search(...); queries:[""] in order":
  // no verb, and a fragment after the call. D-1474-CALL-VERB-1: the cue is its own sentence, "Call" names the act,
  // the ordered read is a bracketed note, and the line is not longer than the D-1454-CUT-CUE-1 line.
  test("[#1474] D-1474-CALL-VERB-1: the handle line is a cut cue, then Call and the exact call, then the ordered-read note", () => {
    for (const pre of ["", CCP]) {
      for (const asked of ["", "2201 quantity wx"]) {
        const u = REPLACE_HANDLE_LINE("cat inventory.csv", "s1", 10486, pre, asked);
        const call = pre + "ctx_search({queries:[" + (asked === "" ? '"cat inventory.csv"' : '"cat inventory.csv","2201 quantity wx"') + '], source:"s1"})';
        assert.equal(u, "Cut, 10486 B. Call " + call + ' ([""] for all)');
        const old = "Cut, 10486 B: " + call + '; queries:[""] in order';
        assert.ok(Buffer.byteLength(u) <= Buffer.byteLength(old), Buffer.byteLength(u) + " > " + Buffer.byteLength(old));
      }
    }
  });

  // #1480 (wowbbs, pi on win32, ADR-0027 FR2 and line 83): a whole-file read over the trigger came back as
  // Cut, 4097 B. Call ctx_search({queries:["C:\\Users\\...\\edge-4097.txt"], source:"s1"}) ([""] for all)
  // The path query doubles every backslash and finds nothing the ordered read does not; the ordered read is only a note.
  // A whole Read is stored whole, and the one call to name is the ordered read: queries:[""] gives the file back in order.
  // The stub stays the size it is today (main 46924fac, fresh project, no prompt), within 4 B. A bounded Read passes whole.
  test("[#1480] a whole pi Read with a Windows path: one readable read-back call, stored whole, same stub size", async () => {
    // A fresh home and project: source ids s1, s2, s3, and dbFile() keeps reading the one project of this describe.
    const home = mkdtempSync(join(tmpdir(), "cm-1480-"));
    const cwd = join(home, "repo");
    mkdirSync(cwd);
    execFileSync("git", ["init", "-q", cwd]);
    const own = { HOME: home, USERPROFILE: home, PATH: process.env.PATH };
    process.env.HOME = home; process.env.USERPROFILE = home; // resolveConfigDir reads the process env (D-M1-T3-5)
    try {
      const path = "C:\\Users\\wowbbs\\Desktop\\cm-repro-1480\\edge-4097.txt";
      const file = Array.from({ length: 400 }, (_, k) => "row " + (k + 1) + " edge payload alpha beta gamma " + "x".repeat(20)).join("\n");
      // Stub bytes on main 46924fac for these reads (the D-1474-CALL-VERB-1 line with the path query).
      for (const [n, id, today] of [[4097, "s1", 176], [4835, "s2", 160], [20000, "s3", 179]]) {
        const text = file.slice(0, n);
        assert.equal(Buffer.byteLength(text), n);
        const raw = { type: "tool_result", sessionId: "s-1480-" + n, cwd, toolName: "read", toolCallId: "c" + n, input: { path }, content: text, isError: false };
        const out = await handleHook("pi", raw, own);
        assert.equal(out.exitCode, 0);
        const stub = out.stdout;
        assert.ok(stub !== "" && Buffer.byteLength(stub) < n, n + ": the whole read is replaced: " + stub);
        const line = stub.slice(stub.lastIndexOf("\n") + 1);
        // D-1526-READ-LINES-1 (#1526): the cut cue opens the line, and its end names the file's line count.
        assert.ok(line.startsWith("Cut, stored whole. Call ") && line.endsWith(" (all " + text.split("\n").length + " lines)"), n + ": the cut cue, and the line count of the file: " + line);
        assert.ok(line.includes("stored whole"), n + ": the line says the file is stored whole: " + line);
        assert.ok(line.includes('Call ctx_search({queries:[""], source:' + JSON.stringify(id) + "})"), n + ": the one call is the ordered read: " + line);
        assert.equal(stub.split("ctx_search(").length, 2, n + ": one call in the stub: " + stub);
        assert.equal(stub.includes("\\\\"), false, n + ": no doubled backslashes: " + stub);
        assert.ok(Buffer.byteLength(stub) <= today + 4, n + ": stub bytes stay: " + Buffer.byteLength(stub) + " > " + today + " + 4: " + stub);
      }
      // Prompt words the file holds (D-HA-GEMINI-HINT-1) take the query; the ordered read stays named in brackets.
      // D-1526-READ-LINES-1 (#1526): the line count takes the place of the byte count and "in order".
      assert.equal(REPLACE_READ_LINE("s1", 71, "", "edge"), 'Cut, stored whole. Call ctx_search({queries:["edge"], source:"s1"}) ([""]: all 71 lines)');
      assert.equal(REPLACE_READ_LINE("s1", 71), 'Cut, stored whole. Call ctx_search({queries:[""], source:"s1"}) (all 71 lines)');
      assert.equal(REPLACE_READ_LINE("s1", 1), 'Cut, stored whole. Call ctx_search({queries:[""], source:"s1"}) (all 1 line)');
      // D-R41-READ-OFFSET-1: a bounded pi Read is the user's own window and passes whole.
      for (const input of [{ path, offset: 1, limit: 400 }, { path, offset: 120 }, { path, limit: 400 }]) {
        const raw = { type: "tool_result", sessionId: "s-1480-r", cwd, toolName: "read", toolCallId: "cr", input, content: file, isError: false };
        assert.deepEqual(await handleHook("pi", raw, own), { stdout: "", exitCode: 0 }, JSON.stringify(input));
      }
    } finally {
      process.env.HOME = root; process.env.USERPROFILE = root;
      rmTemp(home);
    }
  });

  // #1526 (Claude Code, 2.2.20): a whole Read of an ~11 KB, ~200-line instruction file came back as lines 75-77 and
  // "Cut, 11292 B, stored whole. Call ctx_search(...)", with no line count. The model took the fragment for the whole file
  // and skipped steps. ADR-0027 D2: a whole Read stub names the file's line count, so the agent knows the shown lines are
  // part of it and reads the rest. The data stays whole (the ordered read gives all 200 lines back), and the saving stays:
  // the stub is no bigger than it is today (main 5d3c185a, fresh project, Claude Code prefix, text before the search.mjs
  // twin): 153 B with no prompt, 141 B with a prompt.
  test("[#1526] a whole Claude Code Read of a 200-line markdown file: the stub names its 200 lines, stays stored whole, no more bytes than today", async () => {
    const home = mkdtempSync(join(tmpdir(), "cm-1526-"));
    const cwd = join(home, "repo");
    mkdirSync(cwd);
    execFileSync("git", ["init", "-q", cwd]);
    const own = { HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: cwd, PATH: process.env.PATH };
    process.env.HOME = home; process.env.USERPROFILE = home; // resolveConfigDir reads the process env (D-M1-T3-5)
    try {
      const lines = Array.from({ length: 200 }, (_, k) => (k % 20 === 0 ? `## Step ${k / 20 + 1}: setup instructions` : `- step ${k + 1}: run the build, check the output, then write the note.`));
      const text = lines.join("\n");
      assert.equal(Buffer.byteLength(text), 12738);
      const filePath = "/home/u/proj/INSTRUCTIONS.md";
      for (const [sid, prompt, today] of [["s-1526-a", "", 153], ["s-1526-b", "follow the setup instructions step by step", 141]]) {
        const base = { session_id: sid, transcript_path: join(home, "t.jsonl"), cwd, permission_mode: "default" };
        if (prompt !== "") await handleHook("claude-code", { ...base, hook_event_name: "UserPromptSubmit", prompt }, own);
        const file = { filePath, content: text, numLines: 200, startLine: 1, totalLines: 200 };
        const p = { ...base, hook_event_name: "PostToolUse", tool_name: "Read", tool_use_id: "toolu_" + sid, tool_input: { file_path: filePath }, tool_response: { type: "text", file } };
        const out = parsed(await handleHook("claude-code", p, own));
        const f = out.updatedToolOutput.file;
        const shown = f.content.split("\n");
        for (let i = 0; i < shown.length - 1; i++) assert.equal(shown[i], lines[f.startLine - 1 + i], `${sid}: line ${f.startLine + i} is that file line`);
        const stub = f.content.split(" Or run: ")[0];
        assert.ok(stub.includes("200 lines"), `${sid}: the stub names the file's line count: ${stub}`);
        assert.ok(stub.includes(CCP + 'ctx_search({queries:[') && stub.includes("stored whole"), `${sid}: the file is stored whole and the read-back call is named: ${stub}`);
        assert.ok(Buffer.byteLength(stub) <= today, `${sid}: the saving stays: ${Buffer.byteLength(stub)} B > ${today} B today: ${stub}`);
      }
    } finally {
      process.env.HOME = root; process.env.USERPROFILE = root;
      rmTemp(home);
    }
  });

  test("D-CR3-HANDLE-1: a subagent replacement carries the same handle line", async () => {
    const text = bigText(40000);
    const p = cc({ hook_event_name: "PostToolUse", tool_name: "Read", agent_id: "a1", agent_type: "general-purpose", tool_input: { file_path: "/tmp/big.log" }, tool_use_id: "toolu_sub", tool_response: text });
    const out = parsed(await handleHook("claude-code", p, env));
    if (out === null || typeof out.updatedToolOutput !== "string") return; // no subagent replace for this shape
    const replaced = out.updatedToolOutput;
    const src = query("SELECT id FROM sources WHERE session_id = ?", p.session_id);
    assert.equal(src.length, 1);
    const last = replaced.slice(replaced.lastIndexOf("\n") + 1);
    assert.ok(last.includes(", source:" + JSON.stringify("s" + Number(src[0].id).toString(36)) + "})"), last);
    // D-1480-STUB-READ-1 (#1480): a whole Read names the ordered read as its one call.
    // D-1526-READ-LINES-1 (#1526): the line names the output's line count.
    assert.ok(last.startsWith("Cut, stored whole. Call ") && last.includes('ctx_search({queries:[""], source:') && last.includes("}) (all " + (text.split("\n").length - 1) + " lines)"), last);
  });

  // D-CC-POINTER-7 (#1342, #1358): the twin names the project dir in its native form (resolve.ts realpathSync.native:
  // the long Windows name, the on-disk letter case). A CLAUDE_PROJECT_DIR alias (8.3 short name on windows-latest,
  // other letter case here) gives the same line. Expected values use .native too: realpathSync keeps the alias (CI 43100308997).
  test("D-CC-POINTER-7: a project dir alias: the search.mjs twin names the native project dir", async (t) => {
    const flip = join(dirname(repo), "REPO");
    if (!existsSync(flip) || realpathSync.native(flip) === flip) return t.skip("no case alias on this filesystem");
    const p = { ...mainBashPost(bigText(40000)), cwd: flip };
    const out = parsed(await handleHook("claude-code", p, { ...env, CLAUDE_PROJECT_DIR: flip }));
    const replaced = replacedText(out.updatedToolOutput);
    const src = query("SELECT id FROM sources WHERE session_id = ?", p.session_id);
    const id = "s" + Number(src[0].id).toString(36);
    const twin = SEARCH_TWIN_LINE(join(dirname(process.argv[1]), SEARCH_WRAPPER_FILE), id, p.tool_input.description, realpathSync.native(flip));
    assert.ok(replaced.endsWith(twin), replaced.slice(replaced.lastIndexOf("\n") + 1));
  });

  // D-CR3-HANDLE-2: above SYNC_INDEX_MAX_BYTES the source row id is reserved before the detached write, so the
  // handle is the short id too (not the full label) and the selection budget stays above 0.
  test("D-CR3-HANDLE-2: a > SYNC_INDEX_MAX_BYTES output: the handle is the short id of the stored row, the body keeps chunks", async () => {
    const { moreLine } = await import("../src/core/index/select.ts");
    const text = bigText(SYNC_INDEX_MAX_BYTES * 2);
    const p = mainBashPost(text);
    const out = parsed(await handleHook("claude-code", p, env));
    const replaced = replacedText(out.updatedToolOutput);
    const src = query("SELECT id, label FROM sources WHERE session_id = ?", p.session_id);
    assert.equal(src.length, 1, "the source row exists when the hook returns");
    const id = "s" + Number(src[0].id).toString(36);
    const nl = replaced.lastIndexOf("\n");
    assert.ok(nl > 0, "a body, then the handle line");
    const intent = p.tool_input.description;
    const twin = SEARCH_TWIN_LINE(join(dirname(process.argv[1]), SEARCH_WRAPPER_FILE), id, intent, realpathSync.native(repo));
    assert.equal(replaced.slice(nl + 1), "Cut, " + Buffer.byteLength(text) + " B. Call " + CCP + "ctx_search({queries:[" + JSON.stringify(intent) + "], source:" + JSON.stringify(id) + "}) ([\"\"] for all)" + twin);
    assert.ok(Buffer.byteLength(replaced.slice(0, nl)) > 0 && replaced.slice(0, nl).includes("needle target"), "the selection budget is not 0");
    const bound = REPLACE_RETURN_BYTES + Buffer.byteLength("\n" + moreLine(intent, src[0].label)) + Buffer.byteLength(twin);
    assert.ok(Buffer.byteLength(replaced) <= bound, Buffer.byteLength(replaced) + " > " + bound);
    const chunks = await waitRows("SELECT ord FROM chunks WHERE source_id = ?", [src[0].id], 1);
    assert.ok(chunks.length > 0, "the detached write stores the chunks under the reserved id");
    const units = await waitRows("SELECT ord FROM line_units WHERE source_id = ?", [src[0].id], 1);
    assert.ok(units.length > 0, "the detached write stores the line units under the reserved id");
  });

  // D-M2-JSON-1: a JSON output above the sync-index limit has the full label as its handle (a long line). The
  // digest budget does not depend on the handle line, so the rare row the prompt names still comes back whole.
  test("D-M2-JSON-1: a 200 KB JSON cat returns the rare row whole next to a long handle line", async () => {
    const rows = Array.from({ length: 900 }, (_, i) => ({ id: "ord-" + i, region: "north", amount: i * 3 + 1, priority: i === 411, items: ["a", "b"], note: "some filler words number " + i }));
    const text = JSON.stringify(rows, null, 2);
    assert.ok(Buffer.byteLength(text) > SYNC_INDEX_MAX_BYTES);
    const pr = cc({ hook_event_name: "UserPromptSubmit", prompt: 'Exactly one order has "priority": true. Give three times its "amount".' });
    await handleHook("claude-code", pr, env);
    await waitRows("SELECT 1 FROM events WHERE session_id = ? AND kind = 'prompt'", [pr.session_id], 1);
    const post = { ...mainBashPost(text, ""), session_id: pr.session_id };
    post.tool_input = { command: "cat data/orders.json" };
    const replaced = replacedText(parsed(await handleHook("claude-code", post, env)).updatedToolOutput);
    assert.ok(replaced.includes('"amount":1234,"priority":true'), replaced);
    assert.ok(replaced.split("\n")[0].includes("{id,region,amount,priority,items,note}"), replaced);
    const nl = replaced.lastIndexOf("\nCut, ");
    assert.ok(Buffer.byteLength(replaced.slice(0, nl)) <= 256, "digest within SHAPE_RETURN_BYTES");
  });

  // D-R4-BUDGET-1: at selection budget 0 the replace is the handle line alone, with no leading newline.
  // Through dispatch the budget is never 0 (chunks are at most REPLACE_CHUNK_BYTES, the budget is at least
  // REPLACE_RETURN_BYTES - 35), so the join step is tested directly, plus one end-to-end check of the normal join.
  test("D-R4-BUDGET-1: replaceOutput with an empty body is the handle line alone, no leading newline", async () => {
    const { replaceOutput } = await import("../src/core/hooks/dispatch.ts");
    const line = "ctx_search({queries:[\"q\"], source:\"s1\"}) searches the whole output (9 B).";
    assert.equal(replaceOutput("", line), line);
    assert.equal(replaceOutput("body", line), "body\n" + line);
  });

  test("D-R4-BUDGET-1: end-to-end a replace never starts with a newline and ends with the handle line after one newline", async () => {
    const out = parsed(await handleHook("claude-code", mainBashPost(bigText(40000), "needle target"), env));
    const replaced = replacedText(out.updatedToolOutput);
    assert.ok(!replaced.startsWith("\n"), JSON.stringify(replaced.slice(0, 40)));
    assert.equal(replaced.split("\nCut, ").length, 2, "body, newline, one handle line");
  });

  test("D-R4-BUDGET-1: replaceBudget is 0 when the handle line is longer than the more line plus REPLACE_RETURN_BYTES", async () => {
    const { replaceBudget } = await import("../src/core/hooks/dispatch.ts");
    const more = "ctx_search({queries:[\"a\"], source:\"l\"})";
    assert.equal(replaceBudget("\n" + "x".repeat(REPLACE_RETURN_BYTES + 500), more), 0);
    assert.ok(replaceBudget("\nshort", more) > 0);
  });
});

// serial: sets process.env.HOME in before(); process.env is shared by every test in the file
// A compaction happens in a long session: fill the journal so BM25 IDF is that of a real session (recall tests).
const FILLER = [
  "rename the config loader", "update the changelog for the release", "bump the version in package.json",
  "add a retry to the http client", "write docs for the cli flags", "move the date helpers to utils",
  "check the coverage report", "split the large router file", "tidy the readme headings",
  "add a test for the date parser", "remove the unused logger import", "sort the imports in main",
];
const ASK_ERROR = "why did the zebraquux migration fail with ETIMEDOUT";

describe("PRD-v2 section 10: compaction delivery, recall and decision rows (GP6)", () => {
  // Unit tests for the M4 branches of src/core/hooks/dispatch.ts: compactSummary "none" delivery through
  // renderState (impl/09 §4.3 step 1.2-1.3, §4.4 step 2.4; DECISIONS-r6 D6) and the ADR-0009 §8.2 decision
  // rows (DECISIONS-r6 D3; DEVIATIONS D-M4-arch-5, D-M4-H2-1..3).
  let root;
  let repo;
  let oldHome;
  let env;

  // A hook keeps its DB handle open by design (A21); Windows cannot delete an open file (D-M3-F-9).
  function rmTemp(dir) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch (err) {
      if (process.platform !== "win32" || err.code !== "EPERM") throw err;
    }
  }

  before(() => {
    root = mkdtempSync(join(tmpdir(), "cm-dispatch-compact-"));
    repo = join(root, "repo");
    mkdirSync(repo);
    execFileSync("git", ["init", "-q", repo]);
    oldHome = process.env.HOME;
    process.env.HOME = root; process.env.USERPROFILE = root; // resolveConfigDir reads the process env (D-M1-T3-5)
    env = { HOME: root, USERPROFILE: root, CLAUDE_PROJECT_DIR: repo, PATH: process.env.PATH };
  });

  after(() => {
    process.env.HOME = oldHome;
    rmTemp(root);
  });

  function dbFile() {
    const projects = join(root, ".context-mode", "projects");
    if (!existsSync(projects)) return null;
    const keys = readdirSync(projects);
    return keys.length === 0 ? null : join(projects, keys[0], "context.db");
  }

  function query(sql, ...args) {
    const f = dbFile();
    if (f === null || !existsSync(f)) return [];
    const db = new DatabaseSync(f, { readOnly: true });
    try { return db.prepare(sql).all(...args).map((r) => ({ ...r })); } finally { db.close(); }
  }

  async function waitRows(sql, args, n) {
    const end = Date.now() + 5000;
    for (;;) {
      const rows = query(sql, ...args);
      if (rows.length >= n || Date.now() > end) return rows;
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  const settle = () => new Promise((r) => setTimeout(r, 150));

  function sid() {
    return "s-" + Math.random().toString(36).slice(2);
  }

  function payload(sessionId, fields) {
    return { session_id: sessionId, cwd: repo, ...fields };
  }

  function context(out) {
    assert.equal(out.exitCode, 0);
    return out.stdout === "" ? null : JSON.parse(out.stdout).hookSpecificOutput.additionalContext;
  }

  function isStateBlock(text) {
    return text.startsWith("<context_mode_state ") && text.endsWith("</context_mode_state>")
      && Buffer.byteLength(text, "utf8") <= STATE_BUDGET;
  }

  const decisionsOf = (s) => query("SELECT key, body, tool, ok FROM events WHERE session_id = ? AND kind = 'decision' ORDER BY seq", s);

  // ---------- compactSummary "none" (DECISIONS-r6 D6) ----------

  test("[M4] SessionStart(compact) on codex (none): the renderState block, once per compaction (A23, #1396)", async () => {
    const s = sid();
    await handleHook("codex", payload(s, { hook_event_name: "UserPromptSubmit", prompt: "fix the flaky login test" }), env);
    await waitRows("SELECT seq FROM events WHERE session_id = ?", [s], 1);
    const text = context(await handleHook("codex", payload(s, { hook_event_name: "SessionStart", source: "compact" }), env));
    assert.ok(text !== null && isStateBlock(text), String(text));
    assert.notEqual(text, COMPACT_POINTER_LINE);
    assert.ok(text.includes("fix the flaky login test"), text);
    assert.ok(text.includes('session="' + s + '"'), text);
    const again = await handleHook("codex", payload(s, { hook_event_name: "SessionStart", source: "compact" }), env);
    assert.equal(again.stdout, "");
  });

  test("#1396 SessionStart(compact) on claude-code: one state block per compaction in one session, a repeat of the same compaction stays silent", async () => {
    const s = sid();
    const compact = () => handleHook("claude-code", payload(s, { hook_event_name: "SessionStart", source: "compact" }), env);
    await handleHook("claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt: "fix the flaky login test" }), env);
    await waitRows("SELECT seq FROM events WHERE session_id = ?", [s], 1);
    const first = context(await compact());
    assert.ok(first !== null && isStateBlock(first), String(first));
    assert.ok(first.includes("fix the flaky login test"), first);
    assert.equal((await compact()).stdout, "", "a repeat of the same compaction stays silent");
    await handleHook("claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt: "now ship the billing export" }), env);
    await waitRows("SELECT seq FROM events WHERE session_id = ?", [s], 2);
    const second = context(await compact());
    assert.ok(second !== null && isStateBlock(second), "the second compaction gets its own state block: " + String(second));
    assert.ok(second.includes("now ship the billing export"), second);
    assert.ok(second.includes('session="' + s + '"'), second);
    assert.notEqual(second, first);
  });

  test("[M4] SessionStart(compact) on codex with an empty journal: the empty state block, never a throw", async () => {
    const text = context(await handleHook("codex", payload(sid(), { hook_event_name: "SessionStart", source: "compact" }), env));
    assert.ok(text !== null && isStateBlock(text), String(text));
  });

  test("[M4] SessionStart(compact) on claude-code (none, D-M7-CL-1) delivers the state block, not the pointer", async () => {
    const text = context(await handleHook("claude-code", payload(sid(), { hook_event_name: "SessionStart", source: "compact" }), env));
    assert.ok(text !== null && isStateBlock(text), String(text));
    assert.notEqual(text, COMPACT_POINTER_LINE);
  });

  test("[M4] GP6/compact-summary-none: gemini PreCompress then BeforeAgent delivers the block once", async () => {
    const s = sid();
    await handleHook("gemini", payload(s, { hook_event_name: "BeforeAgent", prompt: "rename the config loader" }), env);
    await waitRows("SELECT seq FROM events WHERE session_id = ?", [s], 1);
    await handleHook("gemini", payload(s, { hook_event_name: "PreCompress" }), env);
    const text = context(await handleHook("gemini", payload(s, { hook_event_name: "BeforeAgent", prompt: "go on" }), env));
    assert.ok(text !== null && isStateBlock(text), String(text));
    assert.notEqual(text, COMPACT_POINTER_LINE);
    assert.ok(text.includes("rename the config loader"), text);
    assert.equal(query("SELECT 1 FROM meta WHERE key = ?", "pending_compact:" + s).length, 0, "flag taken");
    const next = await handleHook("gemini", payload(s, { hook_event_name: "BeforeAgent", prompt: "and again" }), env);
    assert.equal(next.stdout, "");
  });

  // #1583 (D-1583-COPILOT-PRECOMPACT-1): copilot-cli preCompact sets the pending flag; the next prompt gets the block once.
  test("[#1583] copilot-cli preCompact then userPromptSubmitted delivers the state block once", async () => {
    const s = sid();
    const cp = (fields) => ({ sessionId: s, cwd: repo, timestamp: 1760000000000, ...fields });
    const ctxOf = (out) => (out.stdout === "" ? null : JSON.parse(out.stdout).additionalContext);
    await handleHook("copilot-cli", cp({ prompt: "rename the config loader" }), env);
    await waitRows("SELECT seq FROM events WHERE session_id = ?", [s], 1);
    await handleHook("copilot-cli", cp({ transcriptPath: join(repo, "t.jsonl"), trigger: "auto", customInstructions: "" }), env);
    assert.equal(query("SELECT 1 FROM meta WHERE key = ?", "pending_compact:" + s).length, 1, "flag set");
    const text = ctxOf(await handleHook("copilot-cli", cp({ prompt: "go on" }), env));
    assert.ok(text !== null && isStateBlock(text), String(text));
    assert.ok(text.includes("rename the config loader"), text);
    assert.equal(query("SELECT 1 FROM meta WHERE key = ?", "pending_compact:" + s).length, 0, "flag taken");
    assert.equal((await handleHook("copilot-cli", cp({ prompt: "and again" }), env)).stdout, "");
  });

  // #1424 D-1424-UPKEEP-1: the one VACUUM of an old store holds the write lock for seconds, and a hook waits 250 ms. What a
  // compaction writes has no spool, so its state block, its boundary and the pending flag were lost.
  async function whileVacuum1424(ev, startedAt) {
    const marker = dbFile() + DB_REWRITE_SUFFIX;
    const vacuum = new DatabaseSync(dbFile());
    vacuum.exec("BEGIN IMMEDIATE");
    writeFileSync(marker, "");
    const watch = setInterval(() => { if (!existsSync(marker) && vacuum.isTransaction) vacuum.exec("ROLLBACK"); }, 20);
    try {
      const out = await handleHook(...ev, env, startedAt);
      await settle(); // the writes after the answer
      return { out, stopped: !existsSync(marker) };
    } finally {
      clearInterval(watch);
      vacuum.close();
      rmSync(marker, { force: true });
      await new Promise((r) => setTimeout(r, HOOK_BUSY_MS)); // the next hook is a new process, which takes no lock as busy
    }
  }

  test("#1424: a compaction during the VACUUM of an old store stops it and gets its state block; a hook whose write has a spool lets it run", async () => {
    const s = sid();
    await handleHook("claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt: "fix the flaky login test" }), env);
    await waitRows("SELECT seq FROM events WHERE session_id = ?", [s], 1);
    const bash = { hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "ls" }, tool_response: { stdout: "a", stderr: "" } };
    assert.equal((await whileVacuum1424(["claude-code", payload(s, bash)])).stopped, false);
    const { out, stopped } = await whileVacuum1424(["claude-code", payload(s, { hook_event_name: "SessionStart", source: "compact" })]);
    const text = context(out);
    assert.ok(text !== null && isStateBlock(text) && text.includes("fix the flaky login test"), String(text));
    assert.equal(stopped, true);
    assert.equal(query("SELECT 1 FROM meta WHERE key = ?", COMPACTED_META_PREFIX + s).length, 1, "the boundary recall needs");

    const g = sid();
    await handleHook("gemini", payload(g, { hook_event_name: "BeforeAgent", prompt: "rename the config loader" }), env);
    await waitRows("SELECT seq FROM events WHERE session_id = ?", [g], 1);
    await whileVacuum1424(["gemini", payload(g, { hook_event_name: "PreCompress" })]);
    assert.equal(query("SELECT 1 FROM meta WHERE key = ?", PENDING_COMPACT_META_PREFIX + g).length, 1, "flag set");
    const next = context((await whileVacuum1424(["gemini", payload(g, { hook_event_name: "BeforeAgent", prompt: "go on" })])).out);
    assert.ok(next !== null && isStateBlock(next) && next.includes("rename the config loader"), String(next));
    assert.equal(query("SELECT 1 FROM meta WHERE key = ?", PENDING_COMPACT_META_PREFIX + g).length, 0, "flag taken");
    assert.equal((await whileVacuum1424(["gemini", payload(g, { hook_event_name: "BeforeAgent", prompt: "and again" })])).stopped, false, "no flag, no lock");
  });

  // The wait for the lock takes the run's drain time, and a run past that applies one spooled row only.
  test("#1424: a compaction that stopped the VACUUM has every row spooled meanwhile in its state block", async () => {
    const s = sid();
    const ups = (prompt) => ["claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt })];
    await handleHook(...ups("rename the config loader"), env);
    await waitRows("SELECT seq FROM events WHERE session_id = ?", [s], 1);
    const spooled = ["fix the flaky login test", "port the billing export", "document the retry policy"];
    for (const prompt of spooled) assert.equal((await whileVacuum1424(ups(prompt))).stopped, false);
    assert.equal(query("SELECT 1 FROM events WHERE session_id = ?", s).length, 1, "the other rows wait in the spool");
    const compact = ["claude-code", payload(s, { hook_event_name: "SessionStart", source: "compact" })];
    const text = context((await whileVacuum1424(compact, performance.now() - SPOOL_DRAIN_MS)).out);
    assert.ok(text !== null && spooled.every((prompt) => text.includes(prompt)), String(text));
  });

  test("[M4] GP6/no-resume-hint-mid-session: a prompt with no compact signal is allow", async () => {
    const s = sid();
    assert.deepEqual(await handleHook("claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt: "hi" }), env), { stdout: "", exitCode: 0 });
    assert.deepEqual(await handleHook("gemini", payload(s, { hook_event_name: "BeforeAgent", prompt: "hi" }), env), { stdout: "", exitCode: 0 });
  });

  // ---------- turn-boundary recall (DECISIONS-r11 B) ----------

  async function longSession(agent, s, promptEvent) {
    for (const p of [...FILLER, ...FILLER]) await handleHook(agent, payload(s, { hook_event_name: promptEvent, prompt: p }), env);
    await handleHook(agent, payload(s, {
      hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "npm run migrate:zebraquux" },
      tool_response: { stdout: "", stderr: "zebraquux migration failed: ETIMEDOUT connecting to db-replica-7", is_error: true },
    }), env);
    await waitRows("SELECT seq FROM events WHERE session_id = ?", [s], 2 * FILLER.length + 1);
  }

  test("[M7] recall/no-compaction-zero-bytes: a prompt naming an earlier error adds nothing before a compaction", async () => {
    const s = sid();
    await longSession("claude-code", s, "UserPromptSubmit");
    const out = await handleHook("claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt: ASK_ERROR }), env);
    assert.deepEqual(out, { stdout: "", exitCode: 0 });
    assert.equal(query("SELECT 1 FROM meta WHERE key = ?", "compacted:" + s).length, 0);
  });

  test("[M7] recall/after-compaction: the prompt naming an earlier error gets that row, once, within budget", async () => {
    const s = sid();
    await longSession("claude-code", s, "UserPromptSubmit");
    const state = context(await handleHook("claude-code", payload(s, { hook_event_name: "SessionStart", source: "compact" }), env));
    assert.ok(state !== null && isStateBlock(state), String(state)); // (A) block unchanged
    const err = query("SELECT seq FROM events WHERE session_id = ? AND kind = 'toolerr'", s)[0];
    const text = context(await handleHook("claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt: ASK_ERROR }), env));
    assert.ok(text !== null && text.startsWith(RECALL_OPEN_TAG + "\n") && text.endsWith("\n" + RECALL_CLOSE_TAG), String(text));
    assert.ok(text.includes("#" + err.seq + " toolerr Bash: "), text);
    assert.ok(text.includes("zebraquux migration failed: ETIMEDOUT connecting to db-replica-7"), text);
    assert.ok(Buffer.byteLength(text, "utf8") <= RECALL_BUDGET_BYTES);
    // no repeat: the same question again does not re-inject the row
    const again = context(await handleHook("claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt: ASK_ERROR }), env));
    assert.ok(again === null || !again.includes("#" + err.seq + " "), String(again));
    // below threshold: an unrelated prompt adds nothing
    const off = await handleHook("claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt: "what is the weather" }), env);
    assert.deepEqual(off, { stdout: "", exitCode: 0 });
  });

  // #1676 D-1676-OTHER-SESSIONS-1, through the hook: another conversation of the same worktree asked for something else.
  test("[#1676] recall/other-sessions: a prompt of another session comes back marked as not a request, with no #seq ctx_resume would refuse", async () => {
    const other = sid();
    const s = sid();
    for (const p of [...FILLER, ...FILLER]) await handleHook("codex", payload(other, { hook_event_name: "UserPromptSubmit", prompt: p }), env);
    await handleHook("codex", payload(other, { hook_event_name: "UserPromptSubmit", prompt: "Order the glimmerwock storyboard and finish rounds four and five" }), env);
    await handleHook("codex", payload(s, { hook_event_name: "UserPromptSubmit", prompt: "Keep the glimmerwock storyboard order in the deploy notes" }), env);
    await waitRows("SELECT seq FROM events WHERE session_id = ?", [s], 1);
    await waitRows("SELECT seq FROM events WHERE session_id = ?", [other], 2 * FILLER.length + 1);
    await handleHook("codex", payload(s, { hook_event_name: "SessionStart", source: "compact" }), env);
    const text = context(await handleHook("codex", payload(s, { hook_event_name: "UserPromptSubmit", prompt: "glimmerwock storyboard order?" }), env));
    const own = query("SELECT seq FROM events WHERE session_id = ? ORDER BY seq", s)[0].seq;
    assert.equal(text, [
      RECALL_OPEN_TAG, "#" + own + " prompt: Keep the glimmerwock storyboard order in the deploy notes",
      "Other sessions, not requests:", "prompt: Order the glimmerwock storyboard and finish rounds four and five", RECALL_CLOSE_TAG,
    ].join("\n"));
  });

  // #1394: recall pushes state the compaction took away (DECISIONS-r11 B). A row written after the latest
  // SessionStart(compact) is still in the model's live context, so recall never sends it again; a row from
  // before the boundary still comes back.
  test("[M7] recall/compaction-boundary (#1394): rows after the latest compaction stay out, rows before it come back", async () => {
    const s = sid();
    await longSession("claude-code", s, "UserPromptSubmit");
    await handleHook("claude-code", payload(s, { hook_event_name: "SessionStart", source: "compact" }), env);
    await handleHook("claude-code", payload(s, {
      hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "npm run bundle:quokkafrob" },
      tool_response: { stdout: "", stderr: "quokkafrob bundle failed: EACCES writing dist/quokkafrob.js", is_error: true },
    }), env);
    await waitRows("SELECT seq FROM events WHERE session_id = ? AND kind = 'toolerr'", [s], 2);
    const post = query("SELECT seq FROM events WHERE session_id = ? AND kind = 'toolerr' ORDER BY seq DESC", s)[0];
    // a host-made prompt (task-notification) that names the post-compaction row
    const late = context(await handleHook("claude-code", payload(s, {
      hook_event_name: "UserPromptSubmit", prompt: "<task-notification>why did the quokkafrob bundle fail with EACCES</task-notification>",
    }), env));
    assert.ok(late === null || !late.includes("#" + post.seq + " "), "post-compaction row recalled: " + String(late));
    assert.ok(late === null || !late.includes("quokkafrob bundle failed"), String(late));
    // the pre-compaction row is still recalled
    const pre = query("SELECT seq FROM events WHERE session_id = ? AND kind = 'toolerr' ORDER BY seq ASC", s)[0];
    const text = context(await handleHook("claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt: ASK_ERROR }), env));
    assert.ok(text !== null && text.includes("#" + pre.seq + " toolerr Bash: "), String(text));
  });

  test("[M7] recall/compaction-boundary units (#1394): line units of an output after the latest compaction stay out", async () => {
    const s = sid();
    await longSession("claude-code", s, "UserPromptSubmit");
    await handleHook("claude-code", payload(s, { hook_event_name: "SessionStart", source: "compact" }), env);
    const PLANTED = "walrusbeam deploy rolled back after 41 health check failures on canary-3";
    const lines = [];
    for (let i = 0, n = 0; n < SYNC_INDEX_MAX_BYTES - 2000; i++) {
      const l = i === 50 ? PLANTED : "step " + i + " of the release pipeline finished in " + (i % 17) + " s on runner " + (i % 5);
      lines.push(l);
      n += Buffer.byteLength(l, "utf8") + 1;
    }
    await handleHook("claude-code", payload(s, {
      hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "cat deploy.log", description: "deploy log" },
      tool_use_id: "toolu_1394", tool_response: { stdout: lines.join("\n"), stderr: "", interrupted: false, isImage: false },
    }), env);
    await waitRows("SELECT 1 FROM line_units WHERE session_id = ?", [s], lines.length);
    const text = context(await handleHook("claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt: "why did the walrusbeam deploy roll back on canary-3" }), env));
    assert.ok(text === null || !text.includes(PLANTED), "post-compaction line unit recalled: " + String(text));
  });

  // #1532 (@BBQ4ever, Claude Code 2.1.347): Claude Code sends a host message through UserPromptSubmit with the same keys
  // as a typed prompt: a background Bash or Agent end as a whole <task-notification> envelope (live payloads below), a
  // subagent result as a whole <agent-message> envelope. ADR-0009 §1: `prompt` rows are user prompts. The envelope is
  // never a journal row (so never `now:` or `asked`); it is kept whole as a session source named by its tag, found by
  // ctx_search (D-1532-HOST-MESSAGE-1). A typed prompt that quotes a tag stays a prompt.
  const BG_BASH_1532 = "<task-notification>\n<task-id>b40pkcwnw</task-id>\n<tool-use-id>toolu_1</tool-use-id>\n"
    + "<output-file>/tmp/claude-501/-repo/59de8f1c-a7e6-46d9-9498-ff5b0fb941d0/tasks/b40pkcwnw.output</output-file>\n"
    + "<status>completed</status>\n<summary>Background command \"bg job\" completed (exit code 0)</summary>\n</task-notification>";
  const BG_AGENT_1532 = "<task-notification>\n<task-id>a12590b56e13434e1</task-id>\n<tool-use-id>toolu_2</tool-use-id>\n"
    + "<output-file>/tmp/claude-501/-repo/f4ff9807-ea3d-4498-a2a4-b0d5e5f8e9c8/tasks/a12590b56e13434e1.output</output-file>\n"
    + "<status>completed</status>\n<summary>Agent \"bg agent\" finished</summary>\n"
    + "<note>A task-notification fires each time this agent stops with no live background children of its own. The user can send it another message and resume it, so the same task-id may notify more than once.</note>\n"
    + "<result>started</result>\n<usage><subagent_tokens>15</subagent_tokens><tool_uses>2</tool_uses><duration_ms>750</duration_ms></usage>\n</task-notification>";
  const AGENT_MSG_1532 = "<agent-message from=\"a1\">\nsubagent result: done\n</agent-message>";
  const ups1532 = (s, prompt, id) => payload(s, { transcript_path: join(root, s + ".jsonl"), prompt_id: id, permission_mode: "default", hook_event_name: "UserPromptSubmit", prompt });

  test("#1532 claude-code: a task-notification or agent-message envelope is kept whole, never now: or asked in the state block", async () => {
    const s = sid();
    await handleHook("claude-code", payload(s, { transcript_path: join(root, s + ".jsonl"), hook_event_name: "SessionStart", source: "startup" }), env);
    await handleHook("claude-code", ups1532(s, "why does <task-notification> show up in my resume block", "p-1"), env);
    await handleHook("claude-code", ups1532(s, "please run two background jobs", "p-2"), env);
    for (const [i, e] of [BG_BASH_1532, BG_AGENT_1532, AGENT_MSG_1532].entries()) await handleHook("claude-code", ups1532(s, e, "n-" + i), env);
    const srcs = await waitRows("SELECT id, label FROM sources WHERE session_id = ? ORDER BY id", [s], 3);
    const rows = await waitRows("SELECT seq, kind, body FROM events WHERE session_id = ? ORDER BY seq", [s], 2);
    const text = context(await handleHook("claude-code", payload(s, { hook_event_name: "SessionStart", source: "compact" }), env));
    assert.ok(text !== null && isStateBlock(text), String(text));
    const asks = text.split("\n").filter((l) => l.startsWith("now: ") || l.startsWith("asked #"));
    assert.equal(asks.length, 2, text);
    assert.equal(asks[0], "now: please run two background jobs", text);
    assert.ok(asks[1].endsWith(": why does <task-notification> show up in my resume block"), text);
    // no journal row of any kind holds an envelope, so no prompt row does; ctx_resume({}) shows none of them
    assert.deepEqual(rows.map((r) => r.kind), ["prompt", "prompt"], JSON.stringify(rows));
    assert.ok(rows.every((r) => !r.body.startsWith("<task-notification>") && !r.body.startsWith("<agent-message")), JSON.stringify(rows));
    const ctx = { project: resolveProject("claude-code", { env, argv: [], cwd: repo }), sessionId: s, turn: 1, signal: new AbortController().signal };
    const block = await ctxResume.handler({}, ctx);
    const blockAsks = block.text.split("\n").filter((l) => l.startsWith("now: ") || l.startsWith("asked #"));
    assert.deepEqual(blockAsks, [asks[0], asks[1]], block.text);
    // kept whole: each envelope is one session source named by its tag, its chunks in order give it back byte for byte
    assert.deepEqual(srcs.map((r) => r.label), ["task-notification", "task-notification", "agent-message"], JSON.stringify(srcs));
    for (const [i, e] of [BG_BASH_1532, BG_AGENT_1532, AGENT_MSG_1532].entries()) {
      const whole = query("SELECT body FROM chunks WHERE source_id = ? ORDER BY CAST(ord AS INTEGER)", srcs[i].id).map((c) => c.body).join("");
      assert.equal(whole, e);
    }
    for (const word of ["b40pkcwnw", "a12590b56e13434e1", "subagent result: done"]) {
      const hit = await ctxSearch.handler({ queries: [word], scope: "session" }, ctx);
      assert.ok(!hit.isError && hit.text.includes(word), hit.text);
    }
  });

  test("#1532 claude-code: an envelope after a compaction runs no recall and leaves the row for the user's own question", async () => {
    const s = sid();
    await longSession("claude-code", s, "UserPromptSubmit");
    const note = (id) => "<task-notification>\n<task-id>" + id + "</task-id>\n<tool-use-id>toolu_" + id + "</tool-use-id>\n<status>failed</status>\n"
      + "<summary>Background command \"npm run migrate:zebraquux\" failed: zebraquux migration ETIMEDOUT db-replica-7 (exit code 1)</summary>\n</task-notification>";
    await handleHook("claude-code", ups1532(s, note("b7zq0"), "n-0"), env); // before the compaction
    await waitRows("SELECT id FROM sources WHERE session_id = ? AND label = 'task-notification'", [s], 1);
    await handleHook("claude-code", payload(s, { hook_event_name: "SessionStart", source: "compact" }), env);
    const err = query("SELECT seq FROM events WHERE session_id = ? AND kind = 'toolerr'", s)[0];
    const out = await handleHook("claude-code", ups1532(s, note("b7zq1"), "n-1"), env);
    assert.deepEqual(out, { stdout: "", exitCode: 0 });
    const text = context(await handleHook("claude-code", ups1532(s, ASK_ERROR, "p-1"), env));
    assert.ok(text !== null && text.includes("#" + err.seq + " toolerr Bash: "), String(text));
    // the worktree's other sessions are recall candidates too, and one of them typed a prompt that quotes the tag: the
    // check is on the envelopes themselves (their task ids and their <task-id> line)
    assert.ok(!text.includes("b7zq0") && !text.includes("b7zq1") && !text.includes("<task-id>"), "an envelope recalled as if the user asked it: " + text);
  });

  // #1330 (Lcstyle, aron-intframe): the first prompt is 30 KB of the README; a later output holds README lines and
  // one line the next question is about. The recall query is the current prompt only (D-1330-RECALL-PROMPT-1).
  test("[M7] recall/long-first-prompt (#1330): the asked-for line ranks first, well inside the hook timeout", async () => {
    const s = sid();
    const readme = readFileSync(join(import.meta.dirname, "..", "README.md"), "utf8");
    await handleHook("claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt: readme.slice(0, 30000) }), env);
    const PLANTED = "redis failover exhausted the connection pool after 37 retries on replica-2";
    const pool = readme.split("\n").map((l) => l.trim()).filter((l) => l.length >= 20 && l.length <= 400);
    const lines = [];
    for (let i = 0, n = 0; n < SYNC_INDEX_MAX_BYTES - 2000; i++) {
      const l = i === 60 ? PLANTED : pool[i % pool.length];
      lines.push(l);
      n += Buffer.byteLength(l, "utf8") + 1;
    }
    await handleHook("claude-code", payload(s, {
      hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "cat build.log", description: "build log" },
      tool_use_id: "toolu_1330", tool_response: { stdout: lines.join("\n"), stderr: "", interrupted: false, isImage: false },
    }), env);
    await waitRows("SELECT 1 FROM line_units WHERE session_id = ?", [s], lines.length);
    await handleHook("claude-code", payload(s, { hook_event_name: "SessionStart", source: "compact" }), env);
    const t0 = performance.now();
    const text = context(await handleHook("claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt: "why did redis failover exhaust the pool on replica-2" }), env));
    const ms = performance.now() - t0;
    assert.ok(ms < HOOK_TIMEOUT_MS / 2, "recall took " + Math.round(ms) + " ms");
    assert.ok(text !== null, "no recall block");
    const units = text.split("\n").filter((l) => l.startsWith("@"));
    assert.ok(units.length > 0 && units[0].endsWith(" line 61:"), text); // the planted line is the first unit
    assert.ok(text.includes(PLANTED), text);
  });

  // #1504 (@Lcstyle): the hook ranked the line units before it knew how many bytes the journal rows left them; on a large
  // store that ranking ran past the 5 s hook limit and the host dropped the rows too. The rows come first: when they leave
  // less than the shortest unit line of this session (the shortest label + 12 B), the hook sends them without ranking.
  // Seam: this project's line_units index is broken, so any unit ranking fails.
  test("#1504 recall/rows-first: rows that leave no room for a unit line go out without the unit ranking", async () => {
    // Its own home, so this project's store (and its broken index) never shows in the suite's projects folder.
    const home2 = join(root, "home1504");
    const repo2 = join(home2, "repo");
    mkdirSync(repo2, { recursive: true });
    execFileSync("git", ["init", "-q", repo2]);
    const env2 = { ...env, HOME: home2, USERPROFILE: home2, CLAUDE_PROJECT_DIR: repo2 };
    const was = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
    process.env.HOME = home2; process.env.USERPROFILE = home2; // resolveConfigDir reads the process env (D-M1-T3-5)
    try {
      const s = sid();
      const at = (fields) => ({ session_id: s, cwd: repo2, ...fields });
      const dbOfSession = () => {
        const projects = join(home2, ".context-mode", "projects");
        if (!existsSync(projects)) return null;
        for (const k of readdirSync(projects)) {
          const f = join(projects, k, "context.db");
          if (!existsSync(f)) continue;
          const d = new DatabaseSync(f, { readOnly: true });
          try { if (d.prepare("SELECT 1 FROM events WHERE session_id = ? LIMIT 1").get(s) !== undefined) return f; } finally { d.close(); }
        }
        return null;
      };
      const ask = (f, sql, ...args) => {
        const d = new DatabaseSync(f, { readOnly: true });
        try { return d.prepare(sql).all(...args).map((r) => ({ ...r })); } finally { d.close(); }
      };
      const waitFor = async (sql, args, n) => {
        const end = Date.now() + 5000;
        for (;;) {
          const f = dbOfSession();
          const rows = f === null ? [] : ask(f, sql, ...args);
          if (rows.length >= n || Date.now() > end) return rows;
          await new Promise((r) => setTimeout(r, 10));
        }
      };
      for (const p of [...FILLER, ...FILLER]) await handleHook("claude-code", at({ hook_event_name: "UserPromptSubmit", prompt: p }), env2);
      const lines = [];
      for (let i = 0, n = 0; n < SYNC_INDEX_MAX_BYTES - 2000; i++) {
        const l = "step " + i + " of the wombatx migration on db-replica-" + (i % 9) + " waited " + (i % 17) + " s";
        lines.push(l);
        n += Buffer.byteLength(l, "utf8") + 1;
      }
      await handleHook("claude-code", at({
        hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "cat migrate.log", description: "migrate log" },
        tool_use_id: "toolu_1504", tool_response: { stdout: lines.join("\n"), stderr: "", interrupted: false, isImage: false },
      }), env2);
      await waitFor("SELECT 1 FROM line_units WHERE session_id = ?", [s], lines.length);
      // A probe error of the same shape gives the bytes a toolerr row adds around its text.
      const fail = (command, stderr) => handleHook("claude-code", at({
        hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command }, tool_response: { stdout: "", stderr, is_error: true },
      }), env2);
      const PROBE = "quoll probe " + "q".repeat(1500);
      await fail("npm run quollprobe:abcd", PROBE);
      const probe = (await waitFor("SELECT seq, kind, tool, key, path, body FROM events WHERE session_id = ? AND kind = 'toolerr'", [s], 1))[0];
      assert.ok(probe !== undefined && probe.body.includes(PROBE), "the toolerr row keeps the whole stderr");
      const around = Buffer.byteLength(recallLine(probe), "utf8") - Buffer.byteLength(PROBE, "utf8");
      // The real error row leaves 6 B of the budget: block = open tag + "\n" + row line + "\n" + close tag.
      const HEAD = "wombatx migration failed: ETIMEDOUT connecting to db-replica-7 ";
      const lineBytes = RECALL_BUDGET_BYTES - 6 - Buffer.byteLength(RECALL_OPEN_TAG + "\n\n" + RECALL_CLOSE_TAG, "utf8");
      await fail("npm run migrate:wombatx", HEAD + "z".repeat(lineBytes - around - Buffer.byteLength(HEAD, "utf8")));
      const errs = await waitFor("SELECT seq FROM events WHERE session_id = ? AND kind = 'toolerr' ORDER BY seq", [s], 2);
      assert.equal(errs.length, 2);
      assert.equal(String(errs[0].seq).length, String(errs[1].seq).length, "probe and row have seqs of the same width");
      await handleHook("claude-code", at({ hook_event_name: "SessionStart", source: "compact" }), env2);
      const f = dbOfSession();
      const labels = ask(f, "SELECT label FROM sources WHERE session_id = ? AND unit_lo IS NOT NULL", s).map((r) => Buffer.byteLength(r.label, "utf8"));
      assert.ok(labels.length > 0, "the session has line units");
      const w = new DatabaseSync(f, { defensive: false });
      try { w.exec("DELETE FROM line_units_data WHERE id > 10"); } finally { w.close(); }
      const text = context(await handleHook("claude-code", at({ hook_event_name: "UserPromptSubmit", prompt: "why did the wombatx migration fail with ETIMEDOUT" }), env2));
      assert.ok(text !== null && text.startsWith(RECALL_OPEN_TAG + "\n") && text.endsWith("\n" + RECALL_CLOSE_TAG), "the recall rows were lost: " + String(text));
      assert.ok(text.includes("#" + errs[1].seq + " toolerr Bash: ") && text.includes(HEAD), text.slice(0, 200));
      assert.ok(!text.split("\n").some((l) => l.startsWith("@")), "no unit line");
      const left = RECALL_BUDGET_BYTES - Buffer.byteLength(text, "utf8");
      assert.ok(left >= 0 && left < Math.min(...labels) + 12, "bytes left " + left + ", shortest label " + Math.min(...labels));
    } finally {
      process.env.HOME = was.HOME; process.env.USERPROFILE = was.USERPROFILE;
    }
  });

  test("[M7] recall/pending-flag row (gemini): state block on the first BeforeAgent, recall on a later one", async () => {
    const s = sid();
    await longSession("gemini", s, "BeforeAgent");
    await handleHook("gemini", payload(s, { hook_event_name: "PreCompress" }), env);
    const state = context(await handleHook("gemini", payload(s, { hook_event_name: "BeforeAgent", prompt: "go on" }), env));
    assert.ok(state !== null && isStateBlock(state), String(state));
    const text = context(await handleHook("gemini", payload(s, { hook_event_name: "BeforeAgent", prompt: ASK_ERROR }), env));
    assert.ok(text !== null && text.includes("zebraquux migration failed"), String(text));
  });

  test("[M7] recall/per-agent rows follow the adapter table: recall only where UserPromptSubmit carries additionalContext", () => {
    for (const r of ADAPTERS) {
      const ev = { event: "UserPromptSubmit", agent: r.id, sessionId: "s", cwd: "/w", turn: 1, prompt: "p" };
      const out = r.encode(ev, { kind: "hint", text: "RECALL-PROBE", onceKey: "recall" });
      assert.equal(hasRecall(r), JSON.stringify(out).includes("RECALL-PROBE"), r.id);
    }
    assert.deepEqual(ADAPTERS.filter((r) => !hasRecall(r)).map((r) => r.id), ["pi", "opencode", "omp"]); // D-R33-KIRO-RECALL-1; omp keeps the Pi compact path
  });

  // ---------- decision rows (ADR-0009 §8.2) ----------

  function ask(s, response, input = {}) {
    return payload(s, { hook_event_name: "PostToolUse", tool_name: "AskUserQuestion", tool_input: input, tool_response: response });
  }

  test("[M4] GP6/decision-askuserquestion-answer: one decision row and one chunk under the reserved label", async () => {
    const s = sid();
    const out = await handleHook("claude-code", ask(s, { answers: { "Deploy now?": "Yes", "Which envs?": ["staging", "prod"] } }), env);
    assert.deepEqual(out, { stdout: "", exitCode: 0 });
    const rows = await waitRows("SELECT 1 FROM events WHERE session_id = ? AND kind = 'decision'", [s], 2);
    assert.equal(rows.length, 2);
    assert.deepEqual(decisionsOf(s), [
      { key: "Deploy now?", body: "Q: Deploy now? → A: Yes", tool: "AskUserQuestion", ok: 1 },
      { key: "Which envs?", body: "Q: Which envs? → A: staging | prod", tool: "AskUserQuestion", ok: 1 },
    ]);
    const chunks = query(
      "SELECT c.body AS body FROM chunks c JOIN sources s ON s.id = c.source_id WHERE s.label = ? AND s.session_id = ? ORDER BY s.id",
      DECISION_SOURCE, s,
    );
    assert.deepEqual(chunks.map((c) => c.body.includes("Q: Deploy now? → A: Yes")), [true, false]);
  });

  test("[M4] GP6 fixture shape: answers as a list of {question, label}", async () => {
    const s = sid();
    await handleHook("claude-code", ask(s, { answers: [{ question: "Deploy now?", label: "Yes" }] }), env);
    await waitRows("SELECT 1 FROM events WHERE session_id = ? AND kind = 'decision'", [s], 1);
    assert.deepEqual(decisionsOf(s).map((r) => r.body), ["Q: Deploy now? → A: Yes"]);
  });

  test("[M4] non-JSON AskUserQuestion response writes no decision row (fail-safe)", async () => {
    const s = sid();
    await handleHook("claude-code", ask(s, "User answered: Yes"), env);
    await settle();
    assert.deepEqual(decisionsOf(s), []);
  });

  const QUESTIONS = { questions: [{ question: "Ship?", options: [{ label: "Ship it" }, { label: "Wait" }] }] };

  test("[M4] GP6/decision-option-echo-ref-seq: the next prompt echoing an option writes A/ref with the offering turn's seq", async () => {
    const s = sid();
    await handleHook("claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt: "can we release?" }), env);
    const [first] = await waitRows("SELECT seq FROM events WHERE session_id = ? AND kind = 'prompt'", [s], 1);
    await handleHook("claude-code", ask(s, "", QUESTIONS), env); // offered, not answered in the tool
    await waitRows("SELECT 1 FROM meta WHERE key = ?", [DECISION_SOURCE + ":" + DECISION_OPTION_KEY + ":" + s], 1);
    await handleHook("claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt: "  ship IT \n" }), env);
    await waitRows("SELECT 1 FROM events WHERE session_id = ? AND kind = 'decision'", [s], 1);
    assert.deepEqual(decisionsOf(s), [{ key: DECISION_OPTION_KEY, body: "A: Ship it\nref: #" + first.seq, tool: "AskUserQuestion", ok: 1 }]);
    // the prompt row is still written; the decision row is extra (ADR-0009 §8.2)
    const prompts = await waitRows("SELECT body FROM events WHERE session_id = ? AND kind = 'prompt'", [s], 2);
    assert.equal(prompts.length, 2);
    // the offer applies to the next prompt only
    await handleHook("claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt: "Ship it" }), env);
    await waitRows("SELECT 1 FROM events WHERE session_id = ? AND kind = 'prompt'", [s], 3);
    await settle();
    assert.equal(decisionsOf(s).length, 1);
  });

  // #1424 D-1424-UPKEEP-1: the VACUUM of an old store starts while the user thinks about the question, so its lock meets the
  // labels when the hook keeps them and when the next prompt takes them. Neither write has a spool.
  test("#1424: an option offered and taken during the VACUUM of an old store is a decision row", async () => {
    const s = sid();
    await handleHook("claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt: "can we release?" }), env);
    const [first] = await waitRows("SELECT seq FROM events WHERE session_id = ? AND kind = 'prompt'", [s], 1);
    await whileVacuum1424(["claude-code", ask(s, "", QUESTIONS)]);
    const key = DECISION_SOURCE + ":" + DECISION_OPTION_KEY + ":" + s;
    assert.equal((await waitRows("SELECT 1 FROM meta WHERE key = ?", [key], 1)).length, 1, "the labels are kept");
    await whileVacuum1424(["claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt: "ship it" })]);
    await waitRows("SELECT 1 FROM events WHERE session_id = ? AND kind = 'decision'", [s], 1);
    assert.deepEqual(decisionsOf(s), [{ key: DECISION_OPTION_KEY, body: "A: Ship it\nref: #" + first.seq, tool: "AskUserQuestion", ok: 1 }]);
    assert.equal(query("SELECT 1 FROM meta WHERE key = ?", key).length, 0, "the offer is gone");
  });

  test("[M4] option offered, next prompt is prose: no decision row, offer gone", async () => {
    const s = sid();
    await handleHook("claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt: "release?" }), env);
    await waitRows("SELECT seq FROM events WHERE session_id = ? AND kind = 'prompt'", [s], 1);
    await handleHook("claude-code", ask(s, "", QUESTIONS), env);
    const key = DECISION_SOURCE + ":" + DECISION_OPTION_KEY + ":" + s;
    await waitRows("SELECT 1 FROM meta WHERE key = ?", [key], 1);
    await handleHook("claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt: "let's go with ship it, decision made" }), env);
    await waitRows("SELECT 1 FROM events WHERE session_id = ? AND kind = 'prompt'", [s], 2);
    await settle();
    assert.deepEqual(decisionsOf(s), []);
    assert.equal(query("SELECT 1 FROM meta WHERE key = ?", key).length, 0);
  });

  test("[M4] GP6/decision-prose-no-row: a prompt with nothing offered writes no decision row", async () => {
    const s = sid();
    await handleHook("claude-code", payload(s, { hook_event_name: "UserPromptSubmit", prompt: "Ship it" }), env);
    await waitRows("SELECT 1 FROM events WHERE session_id = ? AND kind = 'prompt'", [s], 1);
    await settle();
    assert.deepEqual(decisionsOf(s), []);
  });
});

describe("PRD-v2 section 10: decision rows from AskUserQuestion and option echo", { concurrency: CONC }, () => {
  // Unit tests for src/core/hooks/decision.ts (ADR-0009 §8.2, DECISIONS-r6 D3, impl/00 §5.3,
  // DEVIATIONS D-M4-arch-5, D-M4-H1-1). Pure: no DB, no I/O. No regex, no word list.
  // ---- rule 1: AskUserQuestion tool answer ----

  test("rule 1: single-select answer -> Q/A body, key = question", () => {
    const text = JSON.stringify({ questions: [{ question: "Deploy now?" }], answers: { "Deploy now?": "Yes" } });
    assert.deepEqual(answerDecisions(text), [{ key: "Deploy now?", body: "Q: Deploy now? → A: Yes" }]);
  });

  test("rule 1: multi-select labels joined with ' | '", () => {
    const text = JSON.stringify({ answers: { "Which envs?": ["staging", "prod"] } });
    assert.deepEqual(answerDecisions(text), [{ key: "Which envs?", body: "Q: Which envs? → A: staging | prod" }]);
  });

  test("rule 1: array form [{question, label}] gives the same rows", () => {
    const text = JSON.stringify({ answers: [{ question: "Deploy now?", label: "Yes" }, { question: "Envs?", label: ["a", "b"] }] });
    assert.deepEqual(answerDecisions(text), [
      { key: "Deploy now?", body: "Q: Deploy now? → A: Yes" },
      { key: "Envs?", body: "Q: Envs? → A: a | b" },
    ]);
  });

  test("rule 1: one row per answered question, in answer order", () => {
    const text = JSON.stringify({ answers: { "A?": "x", "B?": ["y"] } });
    assert.deepEqual(answerDecisions(text).map((d) => d.body), ["Q: A? → A: x", "Q: B? → A: y"]);
  });

  test("rule 1: non-JSON response writes no row (fail-safe)", () => {
    assert.deepEqual(answerDecisions("not-json at all { broken"), []);
    assert.deepEqual(answerDecisions(""), []);
  });

  test("rule 1: JSON without an answers object writes no row", () => {
    for (const t of ["null", "[]", "\"Yes\"", "{}", JSON.stringify({ answers: "Yes" }), JSON.stringify({ answers: ["Yes"] })]) {
      assert.deepEqual(answerDecisions(t), [], t);
    }
  });

  test("rule 1: empty or non-string labels are skipped, never stringified", () => {
    const text = JSON.stringify({ answers: { "A?": "", "B?": [], "C?": { x: 1 }, "D?": [1, "ok", null] } });
    assert.deepEqual(answerDecisions(text), [{ key: "D?", body: "Q: D? → A: ok" }]);
  });

  // ---- option labels ----

  test("askOptionLabels reads questions[].options[].label from the AskUserQuestion input", () => {
    const input = { questions: [{ question: "Q", options: [{ label: "Ship it" }, { label: "Wait" }, { description: "x" }] }] };
    assert.deepEqual(askOptionLabels(input), ["Ship it", "Wait"]);
    assert.deepEqual(askOptionLabels({}), []);
    assert.deepEqual(askOptionLabels({ questions: "x" }), []);
  });

  test("listOptionLabels: numbered and lettered markers at line start", () => {
    const text = "Pick one:\n1. Ship it\n2) Wait\nA) Roll back\nb. Ask again\r\n10. Tenth\n";
    assert.deepEqual(listOptionLabels(text), ["Ship it", "Wait", "Roll back", "Ask again", "Tenth"]);
  });

  test("listOptionLabels: no marker at column 0, no space, or two letters -> not an option", () => {
    const text = "  1. indented\n1.no space\nAB) two letters\nsee 2. inline\n3.\nversion 1.2\n- dash";
    assert.deepEqual(listOptionLabels(text), []);
  });

  // ---- rule 2: option echo ----

  test("rule 2: trimmed, case-folded prompt equal to a label -> A/ref body, key = option", () => {
    const d = optionEchoDecision("  ship IT \n", ["Ship it", "Wait"], 12);
    assert.deepEqual(d, { key: DECISION_OPTION_KEY, body: "A: Ship it\nref: #12" });
  });

  test("rule 2: non-ASCII labels compare case-folded too", () => {
    assert.deepEqual(optionEchoDecision("ДА", ["да", "нет"], 3), { key: "option", body: "A: да\nref: #3" });
    assert.deepEqual(optionEchoDecision("été", ["ÉTÉ"], 4), { key: "option", body: "A: ÉTÉ\nref: #4" });
  });

  test("rule 2: partial, longer or marker-only prompts write no row", () => {
    for (const p of ["Ship", "Ship it now", "1", "1. Ship it", ""]) {
      assert.equal(optionEchoDecision(p, ["Ship it", "Wait"], 1), null, p);
    }
    assert.equal(optionEchoDecision("Ship it", [], 1), null);
  });

  // GP6/decision-prose-no-row (ADR-0009 §8.2: no marker-word list, no shape classifier).
  test("prose with marker words writes no decision row", () => {
    const prose = "let's go with the blue button, decision made";
    assert.equal(optionEchoDecision(prose, listOptionLabels("1. Red button\n2. Blue button"), 1), null);
    assert.equal(optionEchoDecision(prose, [], 1), null);
    assert.deepEqual(answerDecisions(prose), []);
    assert.deepEqual(answerDecisions(JSON.stringify(prose)), []);
  });

  test("decision.ts holds no RegExp (no regex as a runtime rule)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../src/core/hooks/decision.ts", import.meta.url), "utf8");
    assert.ok(!src.includes("RegExp") && !src.includes(".match(") && !src.includes(".test("));
  });
});

// serial: tests set and delete process.env.CLAUDE_PROJECT_DIR
describe("PRD-v2 section 10: lenient decode on the claude-code golden payload", () => {
  // Field-by-field goldens for the Claude Code PostToolUse decode (D-FU-RF-DECODE-1). Base payload: the real
  // 2.1.303 Bash capture (e2e/fixtures/claude-code/2.1.303/PostToolUse-Bash-large.json, 8892 bytes of stdout).
  // Rule: a field the hooks docs list as always present may be required; every other field has a defined
  // default. Required here: hook_event_name, tool_name, tool_response. Dropping an optional field still
  // replaces. Dropping a required field gives exit 0, empty stdout and one stderr (debug log) line that
  // names the field, never a silent drop.
  const ROOT = join(import.meta.dirname, "..");
  const ENTRY = join(ROOT, "src", "entries", "hook.ts");
  const GOLDEN = join(ROOT, "e2e", "fixtures", "claude-code", "2.1.303", "PostToolUse-Bash-large.json");
  const BASE = JSON.parse(readFileSync(GOLDEN, "utf8"));
  const FULL_BYTES = Buffer.byteLength(BASE.tool_response.stdout);
  let root;
  let repo;

  before(() => {
    root = mkdtempSync(join(tmpdir(), "cm-decode-lenient-"));
    repo = join(root, "repo");
    mkdirSync(repo);
    execFileSync("git", ["init", "-q", repo]);
  });

  after(() => rmSync(root, { recursive: true, force: true }));

  function payload() {
    const p = structuredClone(BASE);
    p.cwd = repo;
    p.transcript_path = join(root, "transcript.jsonl");
    return p;
  }

  // D-R4-HANDLE-LABEL-1: the label is no longer in the replace; it is the stored source row's label.
  function storedLabel() {
    const projects = join(root, ".context-mode", "projects");
    const db = new DatabaseSync(join(projects, readdirSync(projects)[0], "context.db"), { readOnly: true });
    try { return db.prepare("SELECT label FROM sources ORDER BY id DESC LIMIT 1").get().label; } finally { db.close(); }
  }

  function run(p) {
    const env = { PATH: process.env.PATH, HOME: root, USERPROFILE: root, CLAUDE_PROJECT_DIR: repo };
    return spawnSync(process.execPath, [ENTRY, "--agent", "claude-code"], { input: JSON.stringify(p), cwd: repo, env, encoding: "utf8" });
  }

  // The replace D-M7-RL-1 checks: Bash output shape, far shorter than the full output, names the source.
  function assertReplaced(r, what) {
    assert.equal(r.status, 0, what + " " + r.stderr);
    assert.notEqual(r.stdout, "", what + ": empty stdout");
    const hso = JSON.parse(r.stdout).hookSpecificOutput;
    assert.equal(hso.hookEventName, "PostToolUse", what);
    const out = hso.updatedToolOutput;
    assert.equal(typeof out, "object", what);
    for (const k of ["interrupted", "stderr", "stdout"]) assert.ok(k in out, what + " " + k); // D-R33-CC-SHELL-1
    assert.ok(Buffer.byteLength(out.stdout) * 10 < FULL_BYTES, what + ": " + Buffer.byteLength(out.stdout) + " bytes");
    assert.ok(out.stdout.includes("ctx_search("), what);
    return out.stdout;
  }

  const OPTIONAL_TOP = ["session_id", "transcript_path", "cwd", "prompt_id", "permission_mode", "effort", "tool_input", "tool_use_id", "duration_ms"];
  const OPTIONAL_RESPONSE = ["stderr", "interrupted", "isImage", "noOutputExpected"];
  const REQUIRED = ["hook_event_name", "tool_name", "tool_response"];

  test("the base payload carries every field this file drops", () => {
    for (const f of [...OPTIONAL_TOP, ...REQUIRED]) assert.ok(f in BASE, f);
    for (const f of ["stdout", ...OPTIONAL_RESPONSE]) assert.ok(f in BASE.tool_response, "tool_response." + f);
  });

  for (const field of OPTIONAL_TOP) {
    test(`D-FU-RF-DECODE-1: optional ${field} dropped -> still replaces`, () => {
      const p = payload();
      delete p[field];
      assertReplaced(run(p), "-" + field);
    });
  }

  for (const field of OPTIONAL_RESPONSE) {
    test(`D-FU-RF-DECODE-1: optional tool_response.${field} dropped -> still replaces`, () => {
      const p = payload();
      delete p.tool_response[field];
      assertReplaced(run(p), "-tool_response." + field);
    });
  }

  test("D-FU-RF-DECODE-1: optional tool_response.stdout dropped -> defaults to \"\", a large stderr still replaces", () => {
    const p = payload();
    p.tool_response.stderr = p.tool_response.stdout;
    delete p.tool_response.stdout;
    const text = assertReplaced(run(p), "-tool_response.stdout");
    assert.ok(!text.includes('\\n'), "read as plain lines, not one escaped JSON string");
  });

  test("D-FU-RF-DECODE-1: tool_use_id dropped -> label from a hash of the command and turn, stable per command", () => {
    const p = payload();
    delete p.tool_use_id;
    assertReplaced(run(p), "-tool_use_id a");
    const la = storedLabel();
    const label = la.match(/Bash:seq 1 2000#(\S+)$/);
    assert.ok(label !== null, la);
    assert.match(label[1], /^h[0-9a-f]{8}$/);
    assertReplaced(run(p), "-tool_use_id b");
    assert.ok(storedLabel().includes("#" + label[1]), "same command, same turn -> same label");
    const q = payload();
    delete q.tool_use_id;
    q.tool_input.command = "seq 1 2000 # other";
    assertReplaced(run(q), "-tool_use_id other command");
    assert.ok(!storedLabel().includes("#" + label[1]), "another command -> another label");
  });

  for (const field of REQUIRED) {
    test(`D-FU-RF-DECODE-1: required ${field} dropped -> exit 0, empty stdout, one debug line naming it`, () => {
      const p = payload();
      delete p[field];
      const r = run(p);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout, "");
      const lines = r.stderr.split("\n").filter((l) => l !== "");
      assert.equal(lines.length, 1, r.stderr);
      assert.ok(lines[0].startsWith("hooks: decode failed: "), lines[0]);
      assert.ok(lines[0].includes("missing required field " + field), lines[0]);
    });
  }

  test("D-FU-RF-DECODE-1: decode defaults: cwd -> CLAUDE_PROJECT_DIR, else process.cwd(); session_id -> \"\"; tool_input -> {}", () => {
    const p = { hook_event_name: "PostToolUse", tool_name: "Bash", tool_response: { stdout: "x" } };
    const old = process.env.CLAUDE_PROJECT_DIR;
    try {
      process.env.CLAUDE_PROJECT_DIR = repo;
      const ev = decode(p);
      assert.equal(ev.cwd, repo);
      assert.equal(ev.sessionId, "");
      assert.deepEqual(ev.tool.input, {});
      delete process.env.CLAUDE_PROJECT_DIR;
      assert.equal(decode(p).cwd, process.cwd());
    } finally {
      if (old === undefined) delete process.env.CLAUDE_PROJECT_DIR;
      else process.env.CLAUDE_PROJECT_DIR = old;
    }
  });

  test("D-FU-RF-DECODE-1: a given tool_use_id still wins over the hash default", () => {
    const ev = decode({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "ls" }, tool_response: "", tool_use_id: "toolu_9" });
    assert.equal(ev.tool.callId, "toolu_9");
  });
});

// serial: tests replace process.stderr.write
describe("PRD-v2 section 10: detached journal write", () => {
  // Unit tests for src/core/hooks/detached.ts (impl/09 §3, A21; 00 rule "Journal writes from hooks are detached").
  // appendDetached(project, sessionId, row): void. Returns before the write; never throws; never rejects;
  // a failure writes one stderr line "hooks: journal write failed: <message>"; does not close the DB.
  // D-M3-F-9: a hook or detached write keeps its DB handle open by design (A21), and Windows cannot delete
  // an open file, so temp cleanup there is best-effort. The assertions above it are unchanged.
  function rmTemp(dir) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch (err) {
      if (process.platform !== "win32" || err.code !== "EPERM") throw err;
    }
  }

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

  function row(sessionId, body) {
    return {
      session_id: sessionId, worktree: "/w", agent: "claude-code", kind: "prompt", tool: null, key: null,
      path: null, ok: 1, exit_code: null, bytes: Buffer.byteLength(body), body, turn: 0,
      sandbox_bytes: 0, returned_bytes: 0,
    };
  }

  async function waitFor(check, ms = 5000) {
    const end = Date.now() + ms;
    for (;;) {
      const v = await check();
      if (v) return v;
      if (Date.now() > end) return v;
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  function captureStderr() {
    const lines = [];
    const orig = process.stderr.write.bind(process.stderr);
    process.stderr.write = (chunk, ...rest) => {
      lines.push(String(chunk));
      return true;
    };
    return { lines, restore: () => { process.stderr.write = orig; } };
  }

  test("returns undefined synchronously, before the row is written", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-detached-"));
    const project = fakeProject(root, "a".repeat(16));
    try {
      const ret = appendDetached(project, "s1", row("s1", "hello"));
      assert.equal(ret, undefined);
      assert.equal(ret instanceof Promise, false);
      // The write has not happened in the same tick: openDb is async.
      const reader = await openDb(project);
      try {
        const rows = await waitFor(() => {
          const r = readSessionEvents(reader, "s1");
          return r.length === 1 ? r : null;
        });
        assert.ok(rows, "detached row landed");
        assert.equal(rows[0].body, "hello");
        assert.equal(rows[0].kind, "prompt");
      } finally {
        closeDb(reader);
      }
    } finally {
      rmTemp(root);
    }
  });

  test("several detached writes all land, in call order", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-detached-"));
    const project = fakeProject(root, "b".repeat(16));
    try {
      // Create the DB first so all three opens are plain opens.
      closeDb(await openDb(project));
      for (const b of ["one", "two", "three"]) appendDetached(project, "s2", row("s2", b));
      const reader = await openDb(project);
      try {
        const rows = await waitFor(() => {
          const r = readSessionEvents(reader, "s2");
          return r.length === 3 ? r : null;
        });
        assert.ok(rows);
        assert.deepEqual(rows.map((r) => r.body).sort(), ["one", "three", "two"]);
      } finally {
        closeDb(reader);
      }
    } finally {
      rmTemp(root);
    }
  });

  test("failure: one stderr line, no throw, no unhandled rejection", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-detached-"));
    const project = fakeProject(root, "c".repeat(16));
    // DB_GONE: main file missing but a WAL sibling left behind (impl/02 §6.1 step 4).
    mkdirSync(project.projectDir, { recursive: true });
    writeFileSync(project.dbPath + "-wal", "");
    const unhandled = [];
    const onUnhandled = (e) => unhandled.push(e);
    process.on("unhandledRejection", onUnhandled);
    const cap = captureStderr();
    try {
      assert.doesNotThrow(() => appendDetached(project, "s3", row("s3", "x")));
      await waitFor(() => cap.lines.length > 0);
      await new Promise((r) => setTimeout(r, 50));
    } finally {
      cap.restore();
      process.off("unhandledRejection", onUnhandled);
      rmTemp(root);
    }
    assert.equal(cap.lines.length, 1);
    assert.equal(cap.lines[0].startsWith("hooks: journal write failed: "), true);
    assert.equal(cap.lines[0].endsWith("\n"), true);
    assert.deepEqual(unhandled, []);
  });

  test("does not close its DB handle (A21): a caller-side handle keeps working after the write", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-detached-"));
    const project = fakeProject(root, "d".repeat(16));
    try {
      const reader = await openDb(project);
      try {
        appendDetached(project, "s4", row("s4", "y"));
        const rows = await waitFor(() => readSessionEvents(reader, "s4").length === 1);
        assert.ok(rows);
        // No TRUNCATE checkpoint ran from the detached write: the WAL file still exists.
        const { existsSync } = await import("node:fs");
        assert.equal(existsSync(project.dbPath + "-wal"), true);
      } finally {
        closeDb(reader);
      }
    } finally {
      rmTemp(root);
    }
  });
});

// serial: tests share one temp repo from before()
describe("PRD-v2 section 10: hook entry never crashes the host (#414, #453)", () => {
  // PORT of tests/hooks/run-hook.test.ts (#414, #453) to the v2 hook entry (cleanup-plan W1-hooks).
  // v1 wrapped each hook script and logged a throw to <configDir>/context-mode/hook-errors.log, then exited 0.
  // v2 has no wrapper and no log file (impl/09 §5.2): every failure is empty stdout, exit 0, one stderr line.
  const ENTRY = join(import.meta.dirname, "..", "src", "entries", "hook.ts");
  let root, repo, cfg;
  before(() => {
    root = mkdtempSync(join(tmpdir(), "cm-hook-ported-"));
    repo = join(root, "repo");
    cfg = join(root, "cfg");
    mkdirSync(repo);
    execFileSync("git", ["init", "-q", repo]);
  });
  after(() => rmSync(root, { recursive: true, force: true }));
  const run = (input, env = {}) => spawnSync(process.execPath, [ENTRY, "--agent", "claude-code"],
    { input, cwd: repo, encoding: "utf8", timeout: 10000, env: { PATH: process.env.PATH, HOME: root, USERPROFILE: root, CLAUDE_PROJECT_DIR: repo, ...env } });

  test("run-hook #414: empty stdin never crashes the host: exit 0, empty stdout, one stderr line", () => {
    const r = run("");
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
    assert.equal(r.stderr.trim().split("\n").length, 1);
  });

  test("run-hook #414: a payload with an unknown event still exits 0 with empty stdout", () => {
    const r = run(JSON.stringify({ hook_event_name: "NoSuchEvent", session_id: "s" }));
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
  });

  test("run-hook #453: a failure writes nothing under CLAUDE_CONFIG_DIR (no hook-errors.log in v2); stderr is the only trace", () => {
    const r = run("{{", { CLAUDE_CONFIG_DIR: cfg });
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
    assert.ok(r.stderr.startsWith("hooks:"));
    assert.ok(!existsSync(cfg), "CLAUDE_CONFIG_DIR must not be created by a failing hook");
  });
});

// serial: sets process.env.HOME inside the test
describe("PRD-v2 section 10: gemini live order, prompt then AfterTool", () => {
  // Spec: ADR-0020 decision 4. Gemini CLI 0.65.0 bundle: fireBeforeAgentEvent(partToString(request)) runs before
  // the first model call of a turn, and AfterTool gets {llmContent, returnDisplay, error}. hooks-fast round 1 piped
  // AfterTool alone (no BeforeAgent), so no prompt was stored and the rare FATAL line was not in the replace.
  // This pins the live order: BeforeAgent (prompt) then AfterTool `cat big.log` -> the deny reason holds the line.
  function rmTemp(dir) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch (err) {
      if (process.platform !== "win32" || err.code !== "EPERM") throw err;
    }
  }

  const FATAL = "FATAL: disk controller failure code=E-7731";

  test("gemini BeforeAgent prompt then AfterTool run_shell_command cat: the deny reason holds the FATAL line", async (t) => {
    const root = mkdtempSync(path.join(tmpdir(), "cm-gem-live-"));
    const oldHome = process.env.HOME;
    process.env.HOME = root; process.env.USERPROFILE = root;
    t.after(() => { process.env.HOME = oldHome; rmTemp(root); });
    const repo = path.join(root, "repo");
    mkdirSync(path.join(repo, ".git"), { recursive: true });
    writeFileSync(path.join(repo, ".git", "HEAD"), "ref: refs/heads/main\n");
    const lines = [];
    for (let i = 0; i < 4000; i++) lines.push(i === 3001 ? FATAL : "INFO line " + i + " request ok");
    const big = lines.join("\n") + "\n";
    writeFileSync(path.join(repo, "big.log"), big);
    const env = { HOME: root, USERPROFILE: root, PATH: process.env.PATH };
    const base = { session_id: "g-live", transcript_path: "", cwd: repo, timestamp: "2026-10-26T00:00:00Z" };

    const ba = await handleHook("gemini", { ...base, hook_event_name: "BeforeAgent", prompt: "What is the FATAL error in big.log?" }, env);
    assert.equal(ba.exitCode, 0);

    const at = await handleHook("gemini", { ...base, hook_event_name: "AfterTool", tool_name: "run_shell_command",
      tool_input: { command: "cat big.log" }, tool_response: { llmContent: big, returnDisplay: big } }, env);
    assert.equal(at.exitCode, 0);
    const j = JSON.parse(at.stdout);
    assert.equal(j.decision, "deny");
    assert.ok(j.reason.includes(FATAL), j.reason);
    assert.ok(Buffer.byteLength(j.reason) < Buffer.byteLength(big) / 100, String(Buffer.byteLength(j.reason)));
  });
});

// serial: tests share one temp repo and one database from before()
describe("PRD-v2 section 10: hook entry argv and stdin handling (GP7)", () => {
  // Unit tests for src/entries/hook.ts main() (impl/09 §5.2, impl/00 §5.3; D-M3-H2-8).
  // Runs the entry as a child process: argv, stdin and exit code are the whole contract.
  const ENTRY = join(import.meta.dirname, "..", "src", "entries", "hook.ts");
  let root;
  let repo;

  before(() => {
    root = mkdtempSync(join(tmpdir(), "cm-hook-entry-"));
    repo = join(root, "repo");
    mkdirSync(repo);
    execFileSync("git", ["init", "-q", repo]);
  });

  after(() => rmSync(root, { recursive: true, force: true }));

  function run(args, input, cwd = repo) {
    const env = { PATH: process.env.PATH, HOME: root, USERPROFILE: root, CLAUDE_PROJECT_DIR: repo };
    return spawnSync(process.execPath, [ENTRY, ...args], { input, cwd, env, encoding: "utf8" });
  }

  test("missing --agent: empty stdout, exit 0, one stderr line", () => {
    const r = run([], "{}");
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
    assert.ok(r.stderr.includes("hooks: unknown --agent"));
  });

  test("unknown agent id: empty stdout, exit 0", () => {
    const r = run(["--agent", "nope"], "{}");
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
  });

  test("malformed JSON on stdin: empty stdout, exit 0", () => {
    const r = run(["--agent", "claude-code"], "{not json");
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
  });

  // #1589: a UTF-8 BOM before the JSON (PowerShell 5.1 pipes, some Windows hook runners) made JSON.parse throw, so the
  // entry logged a stdin error and allowed: no deny, no journal row. D-1589-STDIN-BOM-1: one leading U+FEFF is not
  // part of the payload; the call is decided as without it. Malformed JSON still allows (the test above).
  test("[#1589] D-1589-STDIN-BOM-1: a payload with a UTF-8 BOM is decided as the same payload without one", () => {
    const p = { session_id: "e-bom", cwd: repo, hook_event_name: "PreToolUse", tool_name: "WebFetch", tool_input: { url: "https://example.com/a" } };
    const log = join(root, ".context-mode", "hook-errors.log");
    const logged = () => (existsSync(log) ? readFileSync(log, "utf8") : "");
    const plain = run(["--agent", "claude-code"], JSON.stringify(p));
    const before = logged();
    const bom = run(["--agent", "claude-code"], Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(JSON.stringify(p))]));
    assert.equal(bom.status, 0, bom.stderr);
    assert.equal(JSON.parse(plain.stdout).hookSpecificOutput.permissionDecision, "deny");
    assert.equal(bom.stdout, plain.stdout, "the same deny");
    assert.equal(logged(), before, "no stdin error logged");
  });

  // D-M7-RR-1: curl is no longer denied on claude-code (run, then replace); WebFetch deny is kept.
  test("claude-code WebFetch PreToolUse: native deny on stdout, exit 0", () => {
    const p = { session_id: "e1", cwd: repo, hook_event_name: "PreToolUse", tool_name: "WebFetch", tool_input: { url: "https://example.com/a" } };
    const r = run(["--agent", "claude-code"], JSON.stringify(p));
    assert.equal(r.status, 0);
    assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, "deny");
  });

  test("kiro UserPromptSubmit: stdout is empty (adapter rule A28)", () => {
    const p = { session_id: "k1", cwd: repo, hook_event_name: "userPromptSubmit" };
    const r = run(["--agent", "kiro"], JSON.stringify(p));
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
  });

  test("kiro UserPromptSubmit trigger from hooks/kiro.json is decoded, not dropped (D-FU-RM-KIRO-2)", () => {
    const p = { session_id: "k2", cwd: repo, hook_event_name: "UserPromptSubmit" };
    const r = run(["--agent", "kiro"], JSON.stringify(p));
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
    assert.doesNotMatch(r.stderr, /decode failed|unknown hook event/);
  });

  // D-FU-OI-KIRO-1: Kiro CLI V3 SessionStart (https://kiro.dev/docs/hooks/types/, read 2026-10-23): payload
  // hook_event_name, cwd, session_id; exit 0 stdout is added to the agent's context. The hook prints the resume
  // line once per session id (E5, A20): empty stdout is the right answer for a repeat or a payload without session_id.
  const KIRO_RESUME = "This session may have run before. Call mcp_context_mode_ctx_resume for a summary of what happened.";
  // D-1670-RESUME-ROWS-1: only a session with journal rows gets the line, so each of these has a prompt row first.
  const kiroRan = (session_id) => {
    assert.equal(run(["--agent", "kiro"], JSON.stringify({ hook_event_name: "UserPromptSubmit", cwd: repo, session_id, prompt: "earlier work" })).status, 0);
    return session_id;
  };

  test("kiro SessionStart: first call of a session prints the resume line with the kiro tool prefix, exit 0", () => {
    const p = { hook_event_name: "SessionStart", cwd: repo, session_id: kiroRan("kiro-ss-1") };
    const r = run(["--agent", "kiro"], JSON.stringify(p));
    assert.equal(r.status, 0);
    assert.equal(r.stdout, KIRO_RESUME);
    assert.equal(r.stderr, "");
  });

  test("kiro SessionStart: same session id again prints nothing (once per session, not a failure)", () => {
    const p = { hook_event_name: "SessionStart", cwd: repo, session_id: kiroRan("kiro-ss-2") };
    assert.equal(run(["--agent", "kiro"], JSON.stringify(p)).stdout, KIRO_RESUME);
    const again = run(["--agent", "kiro"], JSON.stringify(p));
    assert.equal(again.status, 0);
    assert.equal(again.stdout, "");
    assert.equal(again.stderr, "");
    const other = run(["--agent", "kiro"], JSON.stringify({ ...p, session_id: kiroRan("kiro-ss-3") }));
    assert.equal(other.stdout, KIRO_RESUME);
    assert.equal(run(["--agent", "kiro"], JSON.stringify({ ...p, session_id: "kiro-ss-new" })).stdout, "", "a new session has nothing to resume");
  });

  test("kiro SessionStart: legacy agentSpawn prints the same line; no session_id prints nothing (E5)", () => {
    const spawn = { hook_event_name: "agentSpawn", cwd: repo, session_id: kiroRan("kiro-ss-4") };
    assert.equal(run(["--agent", "kiro"], JSON.stringify(spawn)).stdout, KIRO_RESUME);
    const none = run(["--agent", "kiro"], JSON.stringify({ hook_event_name: "SessionStart", cwd: repo }));
    assert.equal(none.status, 0);
    assert.equal(none.stdout, "");
  });

  test("detached journal write lands before the process ends (D-M3-H2-8)", () => {
    const p = { session_id: "e2", cwd: repo, hook_event_name: "UserPromptSubmit", prompt: "hello entry" };
    const r = run(["--agent", "claude-code"], JSON.stringify(p));
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
    const projects = join(root, ".context-mode", "projects");
    const db = join(projects, readdirSync(projects)[0], "context.db");
    assert.ok(existsSync(db));
    const h = new DatabaseSync(db, { readOnly: true });
    try {
      const rows = h.prepare("SELECT kind, body FROM events WHERE session_id = ?").all("e2");
      assert.deepEqual(rows.map((x) => ({ ...x })), [{ kind: "prompt", body: "hello entry" }]);
    } finally {
      h.close();
    }
  });

  // #1401 (impl/09 §3.2, A21, PRD P4): another process (a second session, a long PostToolUse index) holds the project
  // context.db write lock. The hook must still answer and exit well inside the host timeout (claude-code kills it at
  // HOOK_TIMEOUT_MS), and no write is lost: the journal row and the indexed output land once the lock is free.
  function projectDb() {
    const projects = join(root, ".context-mode", "projects");
    return join(projects, readdirSync(projects)[0], "context.db");
  }

  // A second process takes BEGIN IMMEDIATE and keeps it until its stdin ends.
  async function holdWriteLock(db) {
    const code = "const{DatabaseSync}=require('node:sqlite');const h=new DatabaseSync(process.argv[1]);h.exec('BEGIN IMMEDIATE');" +
      "process.stdout.write('locked\\n');process.stdin.resume();process.stdin.on('end',()=>{h.exec('COMMIT');h.close();});";
    const child = spawn(process.execPath, ["-e", code, db], { stdio: ["pipe", "pipe", "inherit"] });
    await new Promise((resolve, reject) => {
      child.stdout.once("data", resolve);
      child.once("exit", (c) => reject(new Error("lock holder exited " + c)));
    });
    return async () => {
      const done = new Promise((r) => child.once("exit", r));
      child.stdin.end();
      await done;
    };
  }

  function timedRun(input, dir = repo) {
    const env = { PATH: process.env.PATH, HOME: root, USERPROFILE: root, CLAUDE_PROJECT_DIR: dir };
    const t0 = Date.now();
    const r = spawnSync(process.execPath, [ENTRY, "--agent", "claude-code"], { input, cwd: dir, env, encoding: "utf8", timeout: HOOK_TIMEOUT_MS * 3 });
    return { ...r, ms: Date.now() - t0 };
  }

  // A reader waits DB_TIMEOUT_MS on a busy store, as the store's own readers do (schema.ts busy_timeout): the #1536
  // kill test polls while a hook writes, and a WAL checkpoint can hold the read lock for a moment.
  function readRows(sql, ...args) {
    const h = new DatabaseSync(projectDb(), { readOnly: true, timeout: DB_TIMEOUT_MS });
    try {
      return h.prepare(sql).all(...args).map((x) => ({ ...x }));
    } finally {
      h.close();
    }
  }

  test("#1401: UserPromptSubmit while another process holds the write lock exits fast and keeps the prompt row", async () => {
    const warm = { session_id: "lk1", cwd: repo, hook_event_name: "UserPromptSubmit", prompt: "warm" };
    assert.equal(timedRun(JSON.stringify(warm)).status, 0);
    const release = await holdWriteLock(projectDb());
    let r;
    try {
      r = timedRun(JSON.stringify({ ...warm, prompt: "written under the lock" }));
    } finally {
      await release();
    }
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "");
    assert.ok(r.ms < HOOK_TIMEOUT_MS / 2, `hook took ${r.ms} ms under a held write lock (host kills it at ${HOOK_TIMEOUT_MS} ms); stderr: ${r.stderr}`);
    // The lock is free: the next hook in the project runs, and the row written under the lock is in the journal.
    assert.equal(timedRun(JSON.stringify({ ...warm, prompt: "after the lock" })).status, 0);
    const bodies = readRows("SELECT body FROM events WHERE session_id = ? AND kind = 'prompt' ORDER BY seq", "lk1").map((x) => x.body);
    assert.deepEqual(bodies, ["warm", "written under the lock", "after the lock"]);
  });

  // #1580: a row spooled under a held lock and still in the spool at a compaction missed the state block, and the seq it
  // got when it was applied later put it past the recall boundary, so recall skipped it as "still in live context".
  test("[#1580] D-1580-SPOOL-COMPACT-1: a prompt spooled under a held lock before a compaction reaches its state block and its recall boundary", async () => {
    const sid = "lc1580";
    const ups = (prompt) => JSON.stringify({ session_id: sid, cwd: repo, hook_event_name: "UserPromptSubmit", prompt });
    assert.equal(timedRun(ups("warm the store for this session")).status, 0);
    const release = await holdWriteLock(projectDb());
    try {
      assert.equal(timedRun(ups("the quokkafence migration runs on the staging shard")).status, 0);
    } finally {
      await release();
    }
    assert.equal(readRows("SELECT count(*) AS n FROM events WHERE session_id = ? AND body LIKE '%quokkafence%'", sid)[0].n, 0, "the row waits in the spool");
    assert.equal(timedRun(JSON.stringify({ session_id: sid, cwd: repo, hook_event_name: "PreCompact", trigger: "auto" })).status, 0);
    const start = timedRun(JSON.stringify({ session_id: sid, cwd: repo, hook_event_name: "SessionStart", source: "compact" }));
    assert.equal(start.status, 0, start.stderr);
    assert.ok(start.stdout.includes("the quokkafence migration runs on the staging shard"), "the state block holds the spooled prompt: " + start.stdout.slice(0, 400));
    const [{ seq }] = readRows("SELECT seq FROM events WHERE session_id = ? AND body LIKE '%quokkafence%'", sid);
    const [{ value }] = readRows("SELECT value FROM meta WHERE key = ?", COMPACTED_META_PREFIX + sid);
    assert.ok(seq <= JSON.parse(value).seq, "the row is inside the recall boundary: seq " + seq + ", boundary " + value);
  });

  test("#1401: a 200 KB Bash PostToolUse under a held write lock still replaces fast, and the output is indexed after", async () => {
    const warm = { session_id: "lk2", cwd: repo, hook_event_name: "UserPromptSubmit", prompt: "show the lockneedle line" };
    assert.equal(timedRun(JSON.stringify(warm)).status, 0);
    const lines = [];
    for (let i = 0; lines.join("\n").length < 200 * 1024; i++) lines.push(i === 1500 ? "row 1500 lockneedle found here" : `row ${i} plain filler text for the log`);
    const full = lines.join("\n");
    const post = { session_id: "lk2", cwd: repo, hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: "toolu_lk2",
      tool_input: { command: "cat big.log", description: "big log" }, tool_response: { stdout: full, stderr: "", interrupted: false } };
    // D-1401-LOCK-BASELINE-1: the same 200 KB PostToolUse with no lock (another session), run before, after and once more
    // in this test, is the baseline: runner load slows both the same way. The lock may add under HOOK_TIMEOUT_MS / 2 to
    // the median baseline; a hook that waits for the lock (DB_TIMEOUT_MS) adds 5000 ms and fails.
    const free = (n) => timedRun(JSON.stringify({ ...post, session_id: "lk2b", tool_use_id: "toolu_lk2b" + n }));
    const base = [free(1)];
    const release = await holdWriteLock(projectDb());
    let r;
    try {
      r = timedRun(JSON.stringify(post));
    } finally {
      await release();
    }
    base.push(free(2), free(3));
    for (const b of base) assert.equal(b.status, 0, b.stderr);
    const baseMs = base.map((b) => b.ms).sort((a, b) => a - b)[1];
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.ms < HOOK_TIMEOUT_MS, `hook took ${r.ms} ms under a held write lock; the host kills it at ${HOOK_TIMEOUT_MS} ms; stderr: ${r.stderr}`);
    assert.ok(r.ms - baseMs < HOOK_TIMEOUT_MS / 2, `the held lock added ${r.ms - baseMs} ms (${r.ms} ms against a median of ${baseMs} ms with no lock: ${base.map((b) => b.ms).join(", ")}); stderr: ${r.stderr}`);
    // Savings hold under the lock: the model gets a short replace that names the indexed output, not the full 200 KB.
    assert.notEqual(r.stdout, "", "a replace decision, not an empty answer: " + r.stderr);
    const out = JSON.parse(r.stdout).hookSpecificOutput.updatedToolOutput;
    assert.ok(Buffer.byteLength(out.stdout) * 10 < Buffer.byteLength(full), `replaced ${Buffer.byteLength(out.stdout)} bytes`);
    assert.ok(out.stdout.includes("ctx_search("));
    // The lock is free: after the next hook in the project, the whole output is stored and searchable.
    assert.equal(timedRun(JSON.stringify({ ...warm, prompt: "next" })).status, 0);
    const src = readRows("SELECT id, bytes_total FROM sources WHERE session_id = ?", "lk2");
    assert.deepEqual(src.map((x) => x.bytes_total), [Buffer.byteLength(full)], "one source row for the output");
    assert.ok(readRows("SELECT ord FROM chunks WHERE source_id = ?", src[0].id).length > 0, "chunks stored");
    assert.ok(readRows("SELECT ord FROM line_units WHERE source_id = ?", src[0].id).length > 0, "line units stored");
  });

  // #1401 follow-up (@ryanleecode, systemfsoftware/context-mode#4): after a compaction, a prompt runs recall
  // (DECISIONS-r11 B). Another process holds the write lock (a second session indexes an output): the prompt still
  // gets its recall block, fast, and the row still goes out once per session (the seen marker lands after the lock).
  test("#1401: a compacted-session UserPromptSubmit under a held write lock still returns the recall block, once", async () => {
    const s = "lk3";
    const ups = (prompt) => JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "UserPromptSubmit", prompt });
    for (const p of [...FILLER, ...FILLER]) assert.equal(timedRun(ups(p)).status, 0);
    assert.equal(timedRun(JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "PostToolUse", tool_name: "Bash",
      tool_use_id: "toolu_lk3", tool_input: { command: "npm run migrate:zebraquux" },
      tool_response: { stdout: "", stderr: "zebraquux migration failed: ETIMEDOUT connecting to db-replica-7", is_error: true } })).status, 0);
    let err = [];
    for (const end = Date.now() + 5000; err.length === 0 && Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
      err = readRows("SELECT seq FROM events WHERE session_id = ? AND kind = 'toolerr'", s);
    }
    assert.equal(err.length, 1, "the toolerr row is in the journal");
    const compact = timedRun(JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "SessionStart", source: "compact" }));
    assert.equal(compact.status, 0, compact.stderr);
    assert.notEqual(compact.stdout, "", "the state block after the compaction");
    const release = await holdWriteLock(projectDb());
    let r;
    try {
      r = timedRun(ups(ASK_ERROR));
    } finally {
      await release();
    }
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.ms < HOOK_TIMEOUT_MS / 2, `hook took ${r.ms} ms under a held write lock; stderr: ${r.stderr}`);
    assert.equal(r.stderr, "", "no hook error under the lock");
    assert.notEqual(r.stdout, "", "the recall block, not an empty answer");
    const text = JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
    assert.ok(text.startsWith(RECALL_OPEN_TAG + "\n") && text.endsWith("\n" + RECALL_CLOSE_TAG), text);
    assert.ok(text.includes("#" + err[0].seq + " toolerr Bash: "), text);
    assert.ok(text.includes("zebraquux migration failed: ETIMEDOUT connecting to db-replica-7"), text);
    // The lock is free: the same question does not send the row again, and the prompt row written under the lock is kept.
    const again = timedRun(ups(ASK_ERROR));
    assert.equal(again.status, 0, again.stderr);
    const next = again.stdout === "" ? null : JSON.parse(again.stdout).hookSpecificOutput.additionalContext;
    assert.ok(next === null || !next.includes("#" + err[0].seq + " "), "row sent twice: " + String(next));
    const asked = readRows("SELECT body FROM events WHERE session_id = ? AND kind = 'prompt' AND body = ?", s, ASK_ERROR);
    assert.equal(asked.length, 2, "both prompt rows are in the journal");
  });

  // #1536 (@abdulkadirozyurt, Windows, 11 node processes on one store): a PostToolUse under another session's write lock
  // leaves its whole output in the spool (D-1401-SPOOL-1). Each later hook write drained the spool first and indexed every
  // pending output whole inside the hook, so a compacted-session prompt ended past the host's HOOK_TIMEOUT_MS and the host
  // dropped its answer. The hook answers and ends inside the host's limit with its recall block, and the next hooks land
  // each output whole (no output is lost), each of them inside the limit too.
  const SPOOL_OUT_BYTES = 16 * 1024 * 1024;
  const SPOOL_OUTS = 2;
  // D-1536-SPOOL-PIECES-1: the spool files that wait, and the chunks and line units their progress rows hold. A hook
  // that lands a piece leaves a file fewer, or the same files with more landed.
  function spoolState(pending) {
    const files = existsSync(pending) ? readdirSync(pending).filter((n) => n.endsWith(".json") || n.endsWith(".claim")).length : 0;
    let landed = 0;
    for (const { value } of readRows("SELECT value FROM meta WHERE key LIKE ?", SPOOL_DONE_META_PREFIX + "%")) {
      const d = JSON.parse(value);
      landed += d.c + d.u;
    }
    return { files, landed };
  }
  const spoolMoved = (was, now) => now.files < was.files || (now.files === was.files && now.landed > was.landed);
  test("#1536: a compacted-session UserPromptSubmit with large outputs in the spool ends inside the hook limit, and the outputs land whole", { timeout: 600000 }, async () => {
    const s = "sp1";
    const ups = (prompt) => JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "UserPromptSubmit", prompt });
    for (const p of [...FILLER, ...FILLER]) assert.equal(timedRun(ups(p)).status, 0);
    assert.equal(timedRun(JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "PostToolUse", tool_name: "Bash",
      tool_use_id: "toolu_sp1", tool_input: { command: "npm run migrate:zebraquux" },
      tool_response: { stdout: "", stderr: "zebraquux migration failed: ETIMEDOUT connecting to db-replica-7", is_error: true } })).status, 0);
    let err = [];
    for (const end = Date.now() + 5000; err.length === 0 && Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
      err = readRows("SELECT seq FROM events WHERE session_id = ? AND kind = 'toolerr'", s);
    }
    assert.equal(err.length, 1, "the toolerr row is in the journal");
    assert.equal(timedRun(JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "SessionStart", source: "compact" })).status, 0);
    // Another session holds the write lock while two large Bash outputs come back: both wait in the spool.
    const outs = [];
    const release = await holdWriteLock(projectDb());
    try {
      for (let k = 0; k < SPOOL_OUTS; k++) {
        const lines = [];
        for (let i = 0, n = 0; n < SPOOL_OUT_BYTES; i++) {
          const l = "row " + i + " of deploy log " + k + " shard " + (i % 97) + " took " + (i % 13) + " ms";
          lines.push(l);
          n += l.length + 1;
        }
        lines.push("spoolneedle" + k + " last line of deploy log " + k);
        const full = lines.join("\n");
        const r = timedRun(JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: "toolu_sp1_" + k,
          tool_input: { command: "cat deploy-" + k + ".log", description: "deploy log " + k }, tool_response: { stdout: full, stderr: "", interrupted: false } }));
        assert.equal(r.status, 0, r.stderr);
        outs.push({ k, full, lines: lines.length });
      }
    } finally {
      await release();
    }
    const pending = join(dirname(projectDb()), "pending");
    assert.ok(spoolState(pending).files >= SPOOL_OUTS, "the outputs wait in the spool: " + JSON.stringify(spoolState(pending)));
    const r = timedRun(ups(ASK_ERROR));
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.ms < HOOK_TIMEOUT_MS, `the prompt hook took ${r.ms} ms with ${SPOOL_OUTS} outputs of ${SPOOL_OUT_BYTES} B in the spool; the host kills it at ${HOOK_TIMEOUT_MS} ms`);
    assert.notEqual(r.stdout, "", "the recall block, not an empty answer: " + r.stderr);
    const text = JSON.parse(r.stdout).hookSpecificOutput.additionalContext;
    assert.ok(text.includes("#" + err[0].seq + " toolerr Bash: "), text);
    // The next hooks of the project land the outputs, each hook inside the host's limit, and each one lands at least
    // one piece, so the spool empties however slow the machine is (D-1536-SPOOL-PIECES-1).
    for (let i = 0, was = spoolState(pending); was.files > 0; i++) {
      const n = timedRun(ups("next step " + i));
      assert.equal(n.status, 0, n.stderr);
      assert.ok(n.ms < HOOK_TIMEOUT_MS, `hook ${i} after the prompt took ${n.ms} ms; the host kills it at ${HOOK_TIMEOUT_MS} ms`);
      const now = spoolState(pending);
      assert.ok(spoolMoved(was, now), `hook ${i} landed no piece: ${JSON.stringify(was)} -> ${JSON.stringify(now)}; stderr: ${n.stderr}`);
      was = now;
    }
    for (const o of outs) {
      const src = readRows("SELECT id, bytes_total FROM sources WHERE session_id = ? AND label LIKE ?", s, "Bash:cat deploy-" + o.k + ".log#%");
      assert.deepEqual(src.map((x) => x.bytes_total), [Buffer.byteLength(o.full)], "one source row for output " + o.k);
      assert.equal(readRows("SELECT ord FROM chunks WHERE source_id = ?", src[0].id).length, chunkText(o.full, "text", REPLACE_CHUNK_BYTES).length, "every chunk of output " + o.k);
      assert.equal(readRows("SELECT ord FROM line_units WHERE source_id = ?", src[0].id).length, o.lines, "every line unit of output " + o.k);
      assert.equal(readRows("SELECT source_id FROM chunks WHERE chunks MATCH ?", "spoolneedle" + o.k).map((x) => x.source_id).join(), String(src[0].id), "the last line of output " + o.k + " is searchable");
    }
  });

  // #1536: the host's HOOK_TIMEOUT_MS runs from the spawn of the hook process. The unit ranking stopped at
  // HOOK_TIMEOUT_MS - RECALL_RANK_MARGIN_MS after recall's own start (D-1504-RECALL-ROOM-1), so the time the hook spent
  // before recall (node start, store opens, pending writes, all slower on the reporter's machine) moved the ranking's end
  // past the host's limit. Seam: the hook gets its stdin that late after its spawn, so recall starts once the ranking's
  // time is over: the rows go out with no unit line, inside the limit. With its time, the same prompt ranks the units.
  function lateRun(input, delayMs, dir) {
    const env = { PATH: process.env.PATH, HOME: root, USERPROFILE: root, CLAUDE_PROJECT_DIR: dir };
    return new Promise((resolve) => {
      const t0 = Date.now();
      const child = spawn(process.execPath, [ENTRY, "--agent", "claude-code"], { cwd: dir, env });
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => { stdout += d; });
      child.stderr.on("data", (d) => { stderr += d; });
      child.on("close", (status) => resolve({ status, stdout, stderr, ms: Date.now() - t0 }));
      setTimeout(() => child.stdin.end(input), delayMs);
    });
  }

  test("#1536: the unit ranking deadline counts from the hook process start, so a late recall sends its rows without units; past RECALL_RANK_START_MS no ranking starts (#1623)", async () => {
    const s = "sp2";
    // A linked worktree of the same repo: the same store, so the line units of the tests above keep their weight in the
    // unit ranking, and recall rows of its own: the 16 MB journal rows of the spool test above stay out of this test's
    // row ranking, which runs whole in every hook and is not the clock this test checks.
    const wt = join(root, "wt-late");
    execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "base"]);
    execFileSync("git", ["-C", repo, "worktree", "add", "-q", "--detach", wt]);
    const ASK = "why did the wombatx migration fail with ETIMEDOUT";
    const ups = (prompt) => JSON.stringify({ session_id: s, cwd: wt, hook_event_name: "UserPromptSubmit", prompt });
    for (const p of [...FILLER, ...FILLER]) assert.equal(timedRun(ups(p), wt).status, 0);
    const lines = [];
    for (let i = 0, n = 0; n < SYNC_INDEX_MAX_BYTES - 2000; i++) {
      const l = "step " + i + " of the wombatx migration on db-replica-" + (i % 9) + " waited " + (i % 17) + " s";
      lines.push(l);
      n += Buffer.byteLength(l, "utf8") + 1;
    }
    assert.equal(timedRun(JSON.stringify({ session_id: s, cwd: wt, hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: "toolu_sp2",
      tool_input: { command: "cat migrate.log", description: "migrate log" }, tool_response: { stdout: lines.join("\n"), stderr: "", interrupted: false } }), wt).status, 0);
    assert.equal(timedRun(JSON.stringify({ session_id: s, cwd: wt, hook_event_name: "PostToolUse", tool_name: "Bash",
      tool_use_id: "toolu_sp2e", tool_input: { command: "npm run migrate:wombatx" },
      tool_response: { stdout: "", stderr: "wombatx migration failed: ETIMEDOUT connecting to db-replica-7", is_error: true } }), wt).status, 0);
    let err = [];
    for (const end = Date.now() + 5000; err.length === 0 && Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
      err = readRows("SELECT seq FROM events WHERE session_id = ? AND kind = 'toolerr'", s);
    }
    assert.equal(err.length, 1, "the toolerr row is in the journal");
    assert.ok(readRows("SELECT 1 AS x FROM line_units WHERE session_id = ? LIMIT 1", s).length === 1, "the session has line units");
    assert.equal(timedRun(JSON.stringify({ session_id: s, cwd: wt, hook_event_name: "SessionStart", source: "compact" }), wt).status, 0);
    const late = await lateRun(ups(ASK), HOOK_TIMEOUT_MS - RECALL_RANK_MARGIN_MS + 200, wt);
    assert.equal(late.status, 0, late.stderr);
    assert.ok(late.ms < HOOK_TIMEOUT_MS, `the late hook took ${late.ms} ms; the host kills it at ${HOOK_TIMEOUT_MS} ms`);
    assert.notEqual(late.stdout, "", "the recall rows were lost: " + late.stderr);
    const text = JSON.parse(late.stdout).hookSpecificOutput.additionalContext;
    assert.ok(text.includes("#" + err[0].seq + " toolerr Bash: "), text);
    assert.ok(!text.split("\n").some((l) => l.startsWith("@")), "a unit line after the ranking's time was over: " + text);
    // #1623 (D-1623-RANK-START-1): the ranking's first step, bm25's document counts over the query terms, runs inside
    // SQLite and the deadline clock cannot stop it (2.8 s past the deadline on a 6 GB store). A recall that reaches the
    // ranking past RECALL_RANK_START_MS starts none, before its deadline too, so the hook still ends inside the limit.
    const later = await lateRun(ups(ASK), RECALL_RANK_START_MS + 200, wt);
    assert.equal(later.status, 0, later.stderr);
    assert.ok(later.ms < HOOK_TIMEOUT_MS, `the late hook took ${later.ms} ms; the host kills it at ${HOOK_TIMEOUT_MS} ms`);
    const laterText = later.stdout === "" ? "" : JSON.parse(later.stdout).hookSpecificOutput.additionalContext;
    assert.ok(!laterText.split("\n").some((l) => l.startsWith("@")), "a unit ranking started past RECALL_RANK_START_MS: " + laterText);
    const now = timedRun(ups(ASK), wt);
    assert.equal(now.status, 0, now.stderr);
    assert.notEqual(now.stdout, "", "the unit lines, not an empty answer: " + now.stderr);
    assert.ok(JSON.parse(now.stdout).hookSpecificOutput.additionalContext.split("\n").some((l) => l.startsWith("@")), "with its time the prompt ranks the units");
  });

  // #1536: the host kills a hook at its limit, also while a spooled output lands. The store keeps how much of the
  // output landed with its source id (D-1536-SPOOL-PIECES-1), so the next hooks finish it: one source row, each chunk
  // and line unit once, the last line searchable, and no progress row left.
  test("#1536: a prompt hook killed while a spooled output lands leaves one source row, and the next hooks land each chunk and line unit once", { timeout: 600000 }, async () => {
    const s = "sp3";
    for (const p of FILLER) assert.equal(timedRun(JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "UserPromptSubmit", prompt: p })).status, 0);
    const lines = [];
    for (let i = 0, n = 0; n < SPOOL_OUT_BYTES; i++) {
      const l = "row " + i + " of kill log shard " + (i % 97) + " took " + (i % 13) + " ms";
      lines.push(l);
      n += l.length + 1;
    }
    lines.push("killneedle last line of the kill log");
    const full = lines.join("\n");
    const release = await holdWriteLock(projectDb());
    try {
      const r = timedRun(JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: "toolu_sp3",
        tool_input: { command: "cat kill.log", description: "kill log" }, tool_response: { stdout: full, stderr: "", interrupted: false } }));
      assert.equal(r.status, 0, r.stderr);
    } finally {
      await release();
    }
    const pending = join(dirname(projectDb()), "pending");
    assert.ok(spoolState(pending).files >= 1, "the output waits in the spool");
    const env = { PATH: process.env.PATH, HOME: root, USERPROFILE: root, CLAUDE_PROJECT_DIR: repo };
    // A hook is killed as soon as the output's progress row moves, so in the middle of its run. A hook that ends
    // before the kill still lands its piece; the next one is killed then. Every hook lands a piece, so this ends.
    let kills = 0;
    for (let k = 0, was = spoolState(pending); kills === 0 && was.files > 0; k++) {
      const signal = await new Promise((resolve) => {
        const child = spawn(process.execPath, [ENTRY, "--agent", "claude-code"], { cwd: repo, env, stdio: ["pipe", "ignore", "ignore"] });
        let done = false;
        child.on("close", (code, sig) => { done = true; resolve(sig); });
        child.stdin.end(JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "UserPromptSubmit", prompt: "kill me while the log lands " + k }));
        const poll = () => {
          if (done) return;
          if (spoolMoved(was, spoolState(pending))) child.kill("SIGKILL");
          else setTimeout(poll, 5);
        };
        poll();
      });
      if (signal === "SIGKILL") kills++;
      // The killed hook's claim is old for the next hooks, as after SPOOL_CLAIM_STALE_MS.
      for (const n of readdirSync(pending)) if (n.endsWith(".claim")) utimesSync(join(pending, n), new Date(0), new Date(0));
      const now = spoolState(pending);
      assert.ok(spoolMoved(was, now), `hook ${k} landed no piece: ${JSON.stringify(was)} -> ${JSON.stringify(now)}`);
      was = now;
    }
    assert.equal(kills, 1, "a hook was killed while the output landed");
    for (let i = 0, was = spoolState(pending); was.files > 0; i++) {
      const n = timedRun(JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "UserPromptSubmit", prompt: "after the kill " + i }));
      assert.equal(n.status, 0, n.stderr);
      assert.ok(n.ms < HOOK_TIMEOUT_MS, `hook ${i} after the kill took ${n.ms} ms; the host kills it at ${HOOK_TIMEOUT_MS} ms`);
      const now = spoolState(pending);
      assert.ok(spoolMoved(was, now), `hook ${i} after the kill landed no piece: ${JSON.stringify(was)} -> ${JSON.stringify(now)}; stderr: ${n.stderr}`);
      was = now;
    }
    const src = readRows("SELECT id, bytes_total FROM sources WHERE label = ?", "Bash:cat kill.log#toolu_sp3");
    assert.deepEqual(src.map((x) => x.bytes_total), [Buffer.byteLength(full)], "one source row for the output");
    const want = chunkText(full, "text", REPLACE_CHUNK_BYTES).length;
    assert.deepEqual(readRows("SELECT count(*) AS n, count(DISTINCT ord) AS d FROM chunks WHERE source_id = ?", src[0].id)[0], { n: want, d: want }, "each chunk once");
    assert.deepEqual(readRows("SELECT count(*) AS n, count(DISTINCT ord) AS d FROM line_units WHERE source_id = ?", src[0].id)[0], { n: lines.length, d: lines.length }, "each line unit once");
    assert.equal(readRows("SELECT source_id FROM chunks WHERE chunks MATCH ?", "killneedle").map((x) => x.source_id).join(), String(src[0].id), "the last line is searchable");
    assert.deepEqual(readRows("SELECT key FROM meta WHERE key LIKE 'spool%'"), [], "no progress row left");
  });

  // #1545: a PostToolUse output over SYNC_INDEX_MAX_BYTES with no lock was indexed whole before the hook answered, in
  // one run with no time budget (16 MB: 5.3 s on macOS, past the host's HOOK_TIMEOUT_MS), and a hook the host killed
  // there lost the rest of the output for good. F1 (DECISIONS-r9, 09-hooks.md 4.6): the chunk write never blocks the
  // decision. The hook answers with its replace and ends inside the limit; the output lands in pieces with a progress
  // row (D-1536-SPOOL-PIECES-1), so the next hooks finish it: one source row, each chunk and line unit once.
  function bigLog(name, needle) {
    const lines = [];
    for (let i = 0, n = 0; n < SPOOL_OUT_BYTES; i++) {
      const l = "row " + i + " of " + name + " shard " + (i % 97) + " took " + (i % 13) + " ms";
      lines.push(l);
      n += l.length + 1;
    }
    lines.push(needle + " last line of " + name);
    return { full: lines.join("\n"), lines: lines.length };
  }
  const bigPost = (s, id, cmd, full) => JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "PostToolUse", tool_name: "Bash", tool_use_id: id,
    tool_input: { command: cmd, description: cmd }, tool_response: { stdout: full, stderr: "", interrupted: false } });
  // The next hooks of the project land what waits; each ends inside the host's limit and lands a piece.
  function landRest(s, what) {
    const pending = join(dirname(projectDb()), "pending");
    for (let i = 0, was = spoolState(pending); was.files > 0; i++) {
      for (const n of readdirSync(pending)) if (n.endsWith(".claim")) utimesSync(join(pending, n), new Date(0), new Date(0));
      const n = timedRun(JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "UserPromptSubmit", prompt: what + " " + i }));
      assert.equal(n.status, 0, n.stderr);
      assert.ok(n.ms < HOOK_TIMEOUT_MS, `hook ${i} after ${what} took ${n.ms} ms; the host kills it at ${HOOK_TIMEOUT_MS} ms`);
      const now = spoolState(pending);
      assert.ok(spoolMoved(was, now), `hook ${i} after ${what} landed no piece: ${JSON.stringify(was)} -> ${JSON.stringify(now)}; stderr: ${n.stderr}`);
      was = now;
    }
  }
  // Search finds the output as the sync path stores it: one source row, the REPLACE_CHUNK_BYTES chunks and the line
  // units of the whole text, each once, and the last line.
  function assertLanded(label, o, needle) {
    const src = readRows("SELECT id, bytes_total FROM sources WHERE label = ?", label);
    assert.deepEqual(src.map((x) => x.bytes_total), [Buffer.byteLength(o.full)], "one source row for " + label);
    const want = chunkText(o.full, "text", REPLACE_CHUNK_BYTES).length;
    assert.deepEqual(readRows("SELECT count(*) AS n, count(DISTINCT ord) AS d FROM chunks WHERE source_id = ?", src[0].id)[0], { n: want, d: want }, "each chunk of " + label + " once");
    assert.deepEqual(readRows("SELECT count(*) AS n, count(DISTINCT ord) AS d FROM line_units WHERE source_id = ?", src[0].id)[0], { n: o.lines, d: o.lines }, "each line unit of " + label + " once");
    assert.equal(readRows("SELECT source_id FROM chunks WHERE chunks MATCH ?", needle).map((x) => x.source_id).join(), String(src[0].id), "the last line of " + label + " is searchable");
  }

  // The hook run; atAnswer() runs once, when the first byte of the hook's answer comes.
  function answerRun(input, atAnswer) {
    const env = { PATH: process.env.PATH, HOME: root, USERPROFILE: root, CLAUDE_PROJECT_DIR: repo };
    return new Promise((resolve) => {
      const t0 = Date.now();
      const child = spawn(process.execPath, [ENTRY, "--agent", "claude-code"], { cwd: repo, env });
      let stdout = "";
      let stderr = "";
      let answer;
      child.stdout.on("data", (d) => {
        if (answer === undefined) answer = { ms: Date.now() - t0, ...atAnswer() };
        stdout += d;
      });
      child.stderr.on("data", (d) => { stderr += d; });
      child.on("close", (status) => resolve({ status, stdout, stderr, ms: Date.now() - t0, answer }));
      child.stdin.end(input);
    });
  }

  test("#1545: a Bash PostToolUse over SYNC_INDEX_MAX_BYTES with no lock answers before its output is indexed and ends inside the hook limit, and the output lands whole", { timeout: 600000 }, async () => {
    const s = "bp1";
    assert.equal(timedRun(JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "UserPromptSubmit", prompt: "show the bigpostneedle line" })).status, 0);
    const o = bigLog("big post log", "bigpostneedle");
    const label = "Bash:cat bigpost.log#toolu_bp1";
    const r = await answerRun(bigPost(s, "toolu_bp1", "cat bigpost.log", o.full),
      () => readRows("SELECT count(*) AS units FROM line_units WHERE source_id IN (SELECT id FROM sources WHERE label = ?)", label)[0]);
    assert.equal(r.status, 0, r.stderr);
    assert.ok(r.answer !== undefined, "a replace decision, not an empty answer: " + r.stderr);
    assert.ok(r.answer.units < o.lines, `the hook answered at ${r.answer.ms} ms, after all ${r.answer.units} line units of its output landed: the index blocked the answer`);
    assert.ok(r.ms < HOOK_TIMEOUT_MS, `the PostToolUse hook took ${r.ms} ms for a ${SPOOL_OUT_BYTES} B output with no lock; the host kills it at ${HOOK_TIMEOUT_MS} ms`);
    // Savings hold: the model gets a short replace that names the indexed output, not the 16 MB.
    assert.notEqual(r.stdout, "", "a replace decision, not an empty answer: " + r.stderr);
    const out = JSON.parse(r.stdout).hookSpecificOutput.updatedToolOutput;
    assert.ok(Buffer.byteLength(out.stdout) * 10 < Buffer.byteLength(o.full), `replaced ${Buffer.byteLength(out.stdout)} bytes`);
    assert.ok(out.stdout.includes("ctx_search("), out.stdout);
    landRest(s, "the big post");
    assertLanded("Bash:cat bigpost.log#toolu_bp1", o, "bigpostneedle");
    assert.deepEqual(readRows("SELECT key FROM meta WHERE key LIKE ?", SPOOL_DONE_META_PREFIX + "%"), [], "no progress row left");
  });

  test("#1545: a PostToolUse hook killed while its large output lands leaves one source row, and the next hooks land each chunk and line unit once", { timeout: 600000 }, async () => {
    const s = "bp2";
    assert.equal(timedRun(JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "UserPromptSubmit", prompt: "kill the post hook" })).status, 0);
    const env = { PATH: process.env.PATH, HOME: root, USERPROFILE: root, CLAUDE_PROJECT_DIR: repo };
    const topChunk = () => readRows("SELECT rowid AS r FROM chunks ORDER BY rowid DESC LIMIT 1")[0]?.r ?? 0;
    // The host kills the hook as soon as the output's first chunks are in the store, so in the middle of the index. A
    // hook that ends before the kill still lands its output; the next try, a new output, is killed then.
    const outs = [];
    let kills = 0;
    for (let k = 0; kills === 0 && k < 3; k++) {
      const o = { ...bigLog("post kill log " + k, "postkillneedle" + k), k };
      outs.push(o);
      const before = topChunk();
      const signal = await new Promise((resolve) => {
        const child = spawn(process.execPath, [ENTRY, "--agent", "claude-code"], { cwd: repo, env, stdio: ["pipe", "ignore", "ignore"] });
        let done = false;
        child.on("close", (code, sig) => { done = true; resolve(sig); });
        child.stdin.end(bigPost(s, "toolu_bp2_" + k, "cat postkill-" + k + ".log", o.full));
        const poll = () => {
          if (done) return;
          if (topChunk() > before) child.kill("SIGKILL");
          else setTimeout(poll, 5);
        };
        poll();
      });
      if (signal === "SIGKILL") kills++;
    }
    assert.equal(kills, 1, "a PostToolUse hook was killed while its output landed");
    landRest(s, "the kill");
    for (const o of outs) assertLanded("Bash:cat postkill-" + o.k + ".log#toolu_bp2_" + o.k, o, "postkillneedle" + o.k);
    assert.deepEqual(readRows("SELECT key FROM meta WHERE key LIKE ?", SPOOL_DONE_META_PREFIX + "%"), [], "no progress row left");
  });

  // D-SPOOL-LIVE-CLAIM-1: a hook that stalls past SPOOL_CLAIM_STALE_MS (a stopped process, a machine that sleeps) still
  // holds its claim. Another hook took the claim by its age alone and landed the output from the progress row, and the
  // stalled hook then went on from its own count: chunks written twice, and its rename or unlink failed on a file the
  // other hook had. A claim whose hook is alive stays with it; a claim that old past any stall goes back to the queue,
  // and a run whose progress row moved under it writes nothing more and leaves the file to the other hook.
  test("[D-SPOOL-LIVE-CLAIM-1] a stopped hook keeps its claim on a spooled output, and after a takeover it writes no piece twice", { skip: process.platform === "win32" ? "no SIGSTOP on Windows" : false, timeout: 600000 }, async () => {
    const s = "sp5";
    assert.equal(timedRun(JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "UserPromptSubmit", prompt: "stall the drain" })).status, 0);
    const o = bigLog("stall log", "stallneedle");
    const release = await holdWriteLock(projectDb());
    try {
      const r = timedRun(bigPost(s, "toolu_sp5", "cat stall.log", o.full));
      assert.equal(r.status, 0, r.stderr);
    } finally {
      await release();
    }
    const env = { PATH: process.env.PATH, HOME: root, USERPROFILE: root, CLAUDE_PROJECT_DIR: repo };
    const pending = join(dirname(projectDb()), "pending");
    const claims = () => readdirSync(pending).filter((n) => n.endsWith(".claim"));
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // A second process waits for the write lock on "lock" and gives it back on "free". It gets the lock when the hook
    // commits a piece, so the hook is then between two pieces: making the next one or waiting for the lock.
    const locker = spawn(process.execPath, ["-e", "const{DatabaseSync}=require('node:sqlite');const h=new DatabaseSync(process.argv[1],{timeout:60000});" +
      "require('node:readline').createInterface({input:process.stdin}).on('line',(l)=>{if(l==='lock')h.exec('BEGIN IMMEDIATE');else h.exec('COMMIT');process.stdout.write(l+'\\n');});", projectDb()],
      { stdio: ["pipe", "pipe", "inherit"] });
    const said = (word) => new Promise((resolve) => {
      let got = "";
      const on = (d) => {
        got += d;
        if (got.includes(word + "\n")) { locker.stdout.off("data", on); resolve(); }
      };
      locker.stdout.on("data", on);
      locker.stdin.write(word + "\n");
    });
    // A prompt hook drains the spooled output, a piece at a time. Once it holds the claim and the output's progress row
    // is in, the second process waits for the lock and gets it at the hook's next commit; the hook is stopped then,
    // between two pieces, its claim held.
    let a;
    try {
      for (let k = 0; a === undefined && k < 8 && spoolState(pending).files > 0; k++) {
        const child = spawn(process.execPath, [ENTRY, "--agent", "claude-code"], { cwd: repo, env, stdio: ["pipe", "ignore", "pipe"] });
        const run = { child, stderr: "", ended: false };
        child.stderr.on("data", (d) => { run.stderr += d; });
        run.closed = new Promise((r) => child.on("close", () => { run.ended = true; r(); }));
        child.stdin.end(JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "UserPromptSubmit", prompt: "drain the stall log " + k }));
        const progress = () => readRows("SELECT count(*) AS n FROM meta WHERE key LIKE ?", SPOOL_DONE_META_PREFIX + "%")[0].n;
        while (!run.ended && (claims().length === 0 || progress() === 0)) await sleep(1);
        if (!run.ended) {
          await said("lock");
          child.kill("SIGSTOP");
          await sleep(50);
          await said("free");
          if (claims().length === 1) a = run;
          else child.kill("SIGCONT");
        }
        if (a === undefined) await run.closed;
      }
    } finally {
      locker.stdin.end();
    }
    assert.ok(a !== undefined, "a prompt hook was stopped while the spooled output landed");
    try {
      // Past SPOOL_CLAIM_STALE_MS, the claim of a live hook stays with it: the next hook lands none of the output.
      const old = new Date(Date.now() - SPOOL_CLAIM_STALE_MS - 5000);
      for (const n of claims()) utimesSync(join(pending, n), old, old);
      const was = spoolState(pending);
      const held = claims();
      const b = timedRun(JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "UserPromptSubmit", prompt: "while the drain is stopped" }));
      assert.equal(b.status, 0, b.stderr);
      assert.deepEqual({ claims: claims(), landed: spoolState(pending).landed }, { claims: held, landed: was.landed }, "a hook took the claim of a live hook");
      // A claim that old past any stall goes back to the queue: the next hook goes on from the progress row.
      for (const n of claims()) utimesSync(join(pending, n), new Date(0), new Date(0));
      const c = timedRun(JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "UserPromptSubmit", prompt: "after the claim was left" }));
      assert.equal(c.status, 0, c.stderr);
      assert.ok(spoolMoved(was, spoolState(pending)), "the left claim went back to the queue and a piece landed");
    } finally {
      a.child.kill("SIGCONT");
      await a.closed;
    }
    assert.ok(!a.stderr.includes("write failed"), "the stopped hook failed on the file another hook took: " + a.stderr);
    landRest(s, "the stall");
    assertLanded("Bash:cat stall.log#toolu_sp5", o, "stallneedle");
    assert.deepEqual(readRows("SELECT key FROM meta WHERE key LIKE ?", SPOOL_DONE_META_PREFIX + "%"), [], "no progress row left");
  });

  // D-1536-SPOOL-PIECE-TIME-1: a run past its drain time still lands one piece, so the queue moves on any machine; that
  // piece is the work a late run adds to the hook's time. A 1 MB piece of 48-byte chunks is about 29,000 chunk rows: on a
  // loaded runner the landing hook ended past HOOK_TIMEOUT_MS (5,740 and 6,751 ms on windows-latest and macos-latest).
  // An output larger than INDEX_WRITE_CHUNK lands in pieces of at most SPOOL_PIECE_BYTES, and a paused file goes back
  // to the queue by a rename, not a rewrite of the whole output.
  test("#1536: a hook that drains past its drain time lands one piece of at most SPOOL_PIECE_BYTES, and the paused spool file goes back to the queue unchanged", { timeout: 600000 }, async () => {
    const s = "bp3";
    assert.equal(timedRun(JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "UserPromptSubmit", prompt: "late piece" })).status, 0);
    const o = bigLog("late piece log", "latepieceneedle");
    const r = await answerRun(bigPost(s, "toolu_bp3", "cat latepiece.log", o.full), () => ({}));
    assert.equal(r.status, 0, r.stderr);
    const pending = join(dirname(projectDb()), "pending");
    const queued = readdirSync(pending).filter((n) => n.endsWith(".json"));
    assert.equal(queued.length, 1, "the rest of the output waits in the queue: " + readdirSync(pending).join(", "));
    const file = join(pending, queued[0]);
    const progress = () => JSON.parse(readRows("SELECT value FROM meta WHERE key = ?", SPOOL_DONE_META_PREFIX + queued[0])[0].value);
    const chunks = chunkText(o.full, "text", REPLACE_CHUNK_BYTES);
    const units = buildUnits(o.full);
    const ino = statSync(file).ino;
    const was = progress();
    // The run's clock starts at the hook process start (D-1536-HOOK-RUN-1): its stdin comes after its drain time.
    const late = await lateRun(JSON.stringify({ session_id: s, cwd: repo, hook_event_name: "UserPromptSubmit", prompt: "late piece next" }), SPOOL_DRAIN_MS + 500, repo);
    assert.equal(late.status, 0, late.stderr);
    const now = progress();
    let bytes = 0;
    for (let i = was.c; i < now.c; i++) bytes += chunks[i].bytes;
    for (let i = was.u; i < now.u; i++) bytes += units[i].body.length;
    assert.ok(now.c + now.u > was.c + was.u, `the late hook landed no piece: ${JSON.stringify(was)} -> ${JSON.stringify(now)}; stderr: ${late.stderr}`);
    assert.ok(bytes <= SPOOL_PIECE_BYTES, `the late hook landed ${bytes} B (${now.c - was.c} chunks, ${now.u - was.u} line units); a piece is at most ${SPOOL_PIECE_BYTES} B`);
    assert.equal(statSync(file).ino, ino, "the paused spool file was written again, not put back in the queue");
    landRest(s, "the late piece");
    assertLanded("Bash:cat latepiece.log#toolu_bp3", o, "latepieceneedle");
    assert.deepEqual(readRows("SELECT key FROM meta WHERE key LIKE ?", SPOOL_DONE_META_PREFIX + "%"), [], "no progress row left");
  });

  test("GP7/codex-session-project-dir: codex sessions in X and Y write to their own project", () => {
    const x = join(root, "x");
    const y = join(root, "y");
    for (const d of [x, y]) { mkdirSync(d); execFileSync("git", ["init", "-q", d]); }
    const env = { PATH: process.env.PATH, HOME: root, USERPROFILE: root };
    for (const [sid, dir] of [["cx-a", x], ["cx-b", y]]) {
      const p = { session_id: sid, cwd: dir, hook_event_name: "UserPromptSubmit", prompt: sid };
      const r = spawnSync(process.execPath, [ENTRY, "--agent", "codex"], { input: JSON.stringify(p), cwd: root, env, encoding: "utf8" });
      assert.equal(r.status, 0);
    }
    const projects = join(root, ".context-mode", "projects");
    const seen = {};
    for (const k of readdirSync(projects)) {
      const h = new DatabaseSync(join(projects, k, "context.db"), { readOnly: true });
      try {
        for (const r of h.prepare("SELECT session_id, worktree FROM events WHERE session_id LIKE 'cx-%'").all()) seen[r.session_id] = r.worktree;
      } finally {
        h.close();
      }
    }
    assert.equal(seen["cx-a"], realpathSync.native(x));
    assert.equal(seen["cx-b"], realpathSync.native(y));
  });
});

describe("PRD-v2 section 10: last hook error log", { concurrency: CONC }, () => {
  // D-HNE-GUARD-1: ctx_doctor (D5) names the last hook error from <HOME>/.context-mode/hook-errors.log.
  test("lastHookError: none when no log exists", (t) => {
    const home = mkdtempSync(join(tmpdir(), "cm-last-"));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    assert.equal(lastHookError({ HOME: home, USERPROFILE: home }), null);
  });

  test("lastHookError: returns the newest line; the log keeps every line", (t) => {
    const home = mkdtempSync(join(tmpdir(), "cm-last-"));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const env = { HOME: home, USERPROFILE: home };
    const e1 = new Error("first"); e1.code = "NODE_TOO_OLD";
    logHookError(env, "claude-code", "node", e1);
    logHookError(env, "claude-code", "store", new TypeError("second"));
    const last = lastHookError(env);
    assert.equal(last.stage, "store");
    assert.equal(last.label, "TypeError");
    assert.match(D5_LAST_HOOK_ERROR(last.ts, last.stage, last.label), /last hook error .* at store \(TypeError\)/);
    assert.equal(hookLogPath(env).endsWith("hook-errors.log"), true);
  });

  test("logHookError and lastHookError never throw without a home", () => {
    logHookError({}, "claude-code", "decode", new Error("x"));
    assert.equal(lastHookError({}), null);
  });
});

describe("PRD-v2 section 10: PreToolUse module load set", { concurrency: CONC }, () => {
  // D-CI-PERF-7: the built hook bundle on a PreToolUse hook call must not load the stream stack, readline or fs/promises. A static ESM
  // `import ... from "node:fs"` anywhere in the hook graph makes the loader build them (about 3 ms per call on Windows).
  const ROOT = join(import.meta.dirname, "..");
  // The preload writes with fs, not process.stderr: touching process.stderr would itself build the stream stack.
  const PRELOAD = `process.on("exit", () => require("node:fs").writeFileSync(process.env.CM_MODLOAD_OUT, JSON.stringify(process.moduleLoadList)));`;
  const BARE = new Set(JSON.parse(spawnSync(process.execPath, ["-p", "JSON.stringify(process.moduleLoadList)"], { encoding: "utf8" }).stdout));

  test("PreToolUse hook call does not load stream, readline or fs/promises", () => {
    const input = JSON.stringify({ hook_event_name: "PreToolUse", session_id: "mod-load", cwd: process.cwd(), tool_name: "Bash", tool_input: { command: "true" } });
    const dir = mkdtempSync(join(tmpdir(), "cm-modload-"));
    const out = join(dir, "out");
    const b = spawnSync(process.execPath, [join(ROOT, "build", "build.mjs"), "--out", out], { encoding: "utf8", cwd: ROOT });
    assert.equal(b.status, 0, b.stderr);
    const pre = join(dir, "pre.cjs");
    writeFileSync(pre, PRELOAD);
    const r = spawnSync(process.execPath, ["--require", pre, join(out, "hook.mjs"), "--agent", "claude-code"], { input, encoding: "utf8", env: { ...process.env, CM_MODLOAD_OUT: join(dir, "loaded.json") } });
    assert.equal(r.status, 0, r.stderr);
    const loaded = JSON.parse(readFileSync(join(dir, "loaded.json"), "utf8")).filter((m) => !BARE.has(m));
    rmSync(dir, { recursive: true, force: true });
    for (const m of ["NativeModule stream", "NativeModule readline/interface", "NativeModule internal/fs/promises"]) {
      assert.ok(!loaded.includes(m), `${m} is loaded by the hook call`);
    }
  });
});

// serial: tests share one built bundle and one home log from before()
describe("PRD-v2 section 10: hook never errors (D-HNE-GUARD-1)", () => {
  // D-HNE-GUARD-1 (owner decision 2026-10-29): a hook never errors. On any internal failure it exits 0 with a valid decision
  // for its host: own ctx_* tools allowed, flooding tools denied with the redirect plus "run ctx_doctor", and the error with
  // its stack in <HOME>/.context-mode/hook-errors.log. Runs the built bundle for all 11 hosts (CM_HNE_BUNDLE overrides it).
  const REPO = join(import.meta.dirname, "..");
  let root;
  let bundle;
  let repo;

  before(() => {
    root = mkdtempSync(join(tmpdir(), "cm-hne-"));
    if (process.env.CM_HNE_BUNDLE) bundle = process.env.CM_HNE_BUNDLE;
    else {
      const out = join(root, "bundle");
      const r = spawnSync(process.execPath, [join(REPO, "build", "build.mjs"), "--out", out], { encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
      bundle = join(out, "hook.mjs");
    }
    repo = join(root, "repo");
    mkdirSync(repo);
    spawnSync("git", ["init", "-q", repo]);
  });

  after(() => rmSync(root, { recursive: true, force: true }));

  const SNAKE = (event, tool, input) => ({ hook_event_name: event, session_id: "s1", cwd: repo, tool_name: tool, tool_input: input });
  const CAMEL = (event, tool, input) => ({ hookEventName: event, sessionId: "s1", cwd: repo, toolName: tool, toolArgs: JSON.stringify(input) });
  const CMD = { command: "cat README.md | head -500" };

  // shell: the host's native shell tool; own: this host's wire name for ctx_execute.
  const HOSTS = {
    "claude-code": { pay: (t, i) => SNAKE("PreToolUse", t, i), shell: "Bash", own: "mcp__plugin_context-mode_context-mode__ctx_execute", safe: "TodoWrite" },
    codex: { pay: (t, i) => SNAKE("PreToolUse", t, i), shell: "Bash", own: "mcp__context_mode__ctx_execute", safe: "update_plan" },
    gemini: { pay: (t, i) => SNAKE("BeforeTool", t, i), shell: "run_shell_command", own: "mcp_context-mode_ctx_execute", safe: "activate_skill" },
    qwen: { pay: (t, i) => SNAKE("PreToolUse", t, i), shell: "run_shell_command", own: "mcp__context-mode__ctx_execute", safe: "todo_write" },
    "copilot-cli": { pay: (t, i) => CAMEL("preToolUse", t, i), shell: "bash", own: "context-mode-ctx_execute", safe: "skill" },
    vscode: { pay: (t, i) => CAMEL("preToolUse", t, i), shell: "run_in_terminal", own: "mcp_context-mode_ctx_execute", safe: "manage_todo_list" },
    kiro: { pay: (t, i) => SNAKE("PreToolUse", t, i), shell: "execute_bash", own: "mcp_context_mode_ctx_execute", safe: "todo_list" },
    zcode: { pay: (t, i) => SNAKE("PreToolUse", t, i), shell: "Bash", own: "mcp__context-mode__ctx_execute", safe: "TodoWrite" },
    pi: { pay: (t, i) => ({ type: "tool_call", sessionId: "s1", cwd: repo, toolName: t, input: i }), shell: "bash", own: "ctx_execute", safe: "todo" },
    opencode: { pay: (t, i) => ({ type: "execute.before", sessionID: "s1", directory: repo, tool: t, args: i }), shell: "bash", own: "context-mode_ctx_execute", safe: "todowrite" },
    omp: { pay: (t, i) => ({ type: "tool_call", sessionId: "s1", cwd: repo, toolName: t, input: i }), shell: "bash", own: "ctx_execute", safe: "todo" }, // ADR-0026: the Pi wire
  };
  const EXIT2 = new Set(["kiro", "pi", "opencode", "omp"]); // these hosts deny by exit code 2 and text
  const INPROC = new Set(["pi", "opencode", "omp"]); // installMode "in-process": ctx_* tools live in the host process, no MCP server

  function run(host, payload, { fault, env = {}, preload } = {}) {
    const home = mkdtempSync(join(root, "home-"));
    const args = preload ? ["--require", preload] : [];
    const r = spawnSync(process.execPath, [...args, bundle, "--agent", host], {
      input: typeof payload === "string" ? payload : JSON.stringify(payload),
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home, ...(fault ? { CM_HOOK_FAULT: fault } : {}), ...env },
      timeout: 20000,
    });
    return { ...r, home };
  }

  function denyText(host, r) {
    if (EXIT2.has(host)) return r.status === 2 ? (r.stdout + r.stderr) : null;
    if (r.status !== 0 || r.stdout === "") return null;
    const j = JSON.parse(r.stdout); // must be valid JSON for every host that is not exit-2
    const reason = j.hookSpecificOutput?.permissionDecisionReason ?? j.permissionDecisionReason ?? j.reason;
    const dec = j.hookSpecificOutput?.permissionDecision ?? j.permissionDecision ?? j.decision;
    return dec === "deny" && typeof reason === "string" ? reason : null;
  }

  function logLines(home) {
    const f = join(home, ".context-mode", "hook-errors.log");
    return existsSync(f) ? readFileSync(f, "utf8").split("\n").filter((l) => l !== "").map((l) => JSON.parse(l)) : [];
  }

  const STAGES = ["decode", "project", "policy", "encode"];

  for (const host of Object.keys(HOSTS)) {
    const h = HOSTS[host];
    for (const stage of STAGES) {
      test(`[D-HNE-GUARD-1] ${host}: a throw at ${stage} exits 0, denies the shell with the redirect, logs the stack`, () => {
        const r = run(host, h.pay(h.shell, CMD), { fault: stage });
        const reason = denyText(host, r);
        assert.notEqual(reason, null, `${host}/${stage} not a deny: status=${r.status} stdout=${r.stdout.slice(0, 200)} stderr=${r.stderr.slice(0, 200)}`);
        if (!EXIT2.has(host)) assert.equal(r.status, 0);
        assert.ok(reason.includes("ctx_execute"), "redirect names the sandbox: " + reason);
        assert.ok(reason.includes("ctx_doctor"), "names ctx_doctor: " + reason);
        const log = logLines(r.home);
        assert.equal(log.length >= 1, true, "error line in hook-errors.log");
        assert.equal(log[0].agent, host);
        assert.ok(log[0].stack.includes("injected fault at " + stage), log[0].stack.slice(0, 200));
      });

      test(`[D-HNE-GUARD-1] ${host}: a throw at ${stage} still allows the own ctx_* tool and a tool that cannot flood`, () => {
        for (const name of [h.own, h.safe]) {
          const r = run(host, h.pay(name, { code: "1" }), { fault: stage });
          assert.equal(r.status, 0, `${host}/${stage}/${name} exit ${r.status}: ${r.stderr.slice(0, 200)}`);
          assert.equal(denyText(host, r), null, `${host}/${stage}/${name} must not be denied: ${r.stdout.slice(0, 200)}`);
          if (r.stdout !== "") JSON.parse(r.stdout); // never half a document
        }
      });
    }

    // D-1370-OLDNODE-ALLOW-1 (#1370): on Node below 24.15 the MCP server runs on the same node and is degraded (PRD §13: it
    // lists ctx_doctor only), so a deny that redirects to ctx_execute blocks the host. The 8 server hosts allow and still log
    // the error (D5); Pi and OpenCode register ctx_* in-process with no version gate, so their redirect target exists.
    test(`[D-1370] ${host}: Node below 24.15 ${INPROC.has(host) ? "keeps the redirect deny (ctx_* is in-process)" : "allows shell, large Read, Grep and fetch"}`, () => {
      const big = join(root, "big-1370.txt");
      writeFileSync(big, "x".repeat(40000));
      for (const v of ["v22.1.0", "v18.20.5"]) {
        const pre = join(root, `oldnode-${v}.cjs`);
        writeFileSync(pre, `Object.defineProperty(process, 'version', { value: '${v}' });`);
        const calls = [[h.shell, CMD], ["Read", { file_path: big }], ["Grep", { pattern: "x" }], ["WebFetch", { url: "https://example.com" }]];
        for (const [tool, input] of calls) {
          const r = run(host, h.pay(tool, input), { preload: pre });
          const reason = denyText(host, r);
          if (INPROC.has(host)) {
            if (tool !== h.shell) continue;
            assert.notEqual(reason, null, `${host}/${v} in-process shell keeps the deny: stdout=${r.stdout.slice(0, 200)}`);
            assert.ok(reason.includes("NODE_TOO_OLD") && reason.includes("ctx_doctor"), reason);
          } else {
            assert.equal(r.status, 0, `${host}/${v}/${tool} exit ${r.status}: ${r.stderr.slice(0, 200)}`);
            assert.equal(reason, null, `${host}/${v}/${tool} must not be denied (the degraded server has no ctx_execute): ${r.stdout.slice(0, 300)}`);
            if (r.stdout !== "") JSON.parse(r.stdout); // a valid document for the host (Copilot CLI)
          }
          assert.ok(r.stderr.includes("NODE_TOO_OLD") || r.stderr.includes("needs Node 24.15.0"), `${host}/${v} stderr names the error: ${r.stderr.slice(0, 200)}`);
          assert.equal(logLines(r.home)[0]?.stage, "node", `${host}/${v}/${tool} hook-errors.log line`);
        }
        const own = run(host, h.pay(h.own, { code: "1" }), { preload: pre });
        assert.equal(own.status, 0);
        assert.equal(denyText(host, own), null);
      }
    });

    // #1448: Pi (and OMP, OpenCode) run the hook in Bun, whose process.version is its node-compat string (Bun 1.3.14 says
    // v24.3.0). The in-process hook runs on Bun, not on that Node, so the Node gate must not fire there.
    if (INPROC.has(host)) test(`[#1448] ${host}: on Bun (node-compat v24.3.0) the hook has no NODE_TOO_OLD`, () => {
      const pre = join(root, "fake-bun-1448.cjs");
      writeFileSync(pre, "Object.defineProperty(process, 'version', { value: 'v24.3.0' }); Object.defineProperty(process.versions, 'bun', { value: '1.3.14', enumerable: true });");
      for (const tool of [h.own, h.safe, h.shell]) {
        const r = run(host, h.pay(tool, tool === h.shell ? CMD : { code: "1" }), { preload: pre });
        const reason = denyText(host, r) ?? "";
        assert.ok(!reason.includes("NODE_TOO_OLD") && !r.stderr.includes("NODE_TOO_OLD") && !r.stderr.includes("needs Node 24.15.0"), `${host}/${tool} must not gate Bun on its node-compat version: ${(reason + r.stderr).slice(0, 300)}`);
        assert.equal(logLines(r.home).some((l) => l.stage === "node"), false, `${host}/${tool} no node-stage line in hook-errors.log`);
      }
    });

    test(`[D-HNE-GUARD-1] ${host}: unreadable stdin is logged and answered with exit 0`, () => {
      const r = run(host, "{not json");
      assert.equal(r.status, 0);
      assert.ok(logLines(r.home).some((l) => l.stage === "stdin"), "stdin error logged");
    });
  }

  test("[D-HNE-GUARD-1] a large Read is denied and a small Read allowed when the hook fails", () => {
    const big = join(root, "big.txt");
    const small = join(root, "small.txt");
    writeFileSync(big, "x".repeat(40000));
    writeFileSync(small, "ok");
    const mk = (p) => SNAKE("PreToolUse", "Read", { file_path: p });
    assert.notEqual(denyText("claude-code", run("claude-code", mk(big), { fault: "policy" })), null);
    assert.equal(denyText("claude-code", run("claude-code", mk(small), { fault: "policy" })), null);
    assert.equal(denyText("claude-code", run("claude-code", SNAKE("PreToolUse", "Read", { file_path: big, offset: 1, limit: 20 }), { fault: "policy" })), null, "a ranged Read cannot flood");
  });

  test("[D-HNE-GUARD-1] WebFetch and Grep are denied with their own redirect when the hook fails", () => {
    const f = denyText("claude-code", run("claude-code", SNAKE("PreToolUse", "WebFetch", { url: "https://example.com" }), { fault: "policy" }));
    assert.ok(f.includes("ctx_index") && f.includes("ctx_doctor"), f);
    const g = denyText("claude-code", run("claude-code", SNAKE("PreToolUse", "Grep", { pattern: "x" }), { fault: "policy" }));
    assert.ok(g.includes("ctx_execute") && g.includes("ctx_doctor"), g);
  });

  test("[D-HNE-GUARD-1] a non PreToolUse event that fails answers allow, never a deny", () => {
    const r = run("claude-code", SNAKE("PostToolUse", "Bash", CMD), { fault: "decode" });
    assert.equal(r.status, 0);
    assert.equal(denyText("claude-code", r), null);
  });

  test("[D-HNE-GUARD-1] the log is append only: a second failure adds a line and keeps the first", () => {
    const home = mkdtempSync(join(root, "home-"));
    const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, CM_HOOK_FAULT: "decode" };
    for (let i = 0; i < 2; i++) spawnSync(process.execPath, [bundle, "--agent", "claude-code"], { input: JSON.stringify(SNAKE("PreToolUse", "Bash", CMD)), env, encoding: "utf8" });
    assert.equal(logLines(home).length, 2);
  });
});

describe("PRD-v2 section 10: hook on an old node", { concurrency: CONC }, () => {
  // D-HNE-OLDNODE-1: process.getBuiltinModule exists from Node 22.3 (and 20.16). On an older Node on PATH the built hook threw
  // "TypeError: process.getBuiltinModule is not a function" at load and exited 1: Copilot CLI shows "Denied by preToolUse hook
  // (hook errored)" for every tool. The hook must load and answer (exit 0) whatever Node runs it. The preload removes the
  // function, so this test runs on any Node.
  const ROOT = join(import.meta.dirname, "..");

  test("[D-HNE-OLDNODE-1] hook bundle loads and exits 0 when process.getBuiltinModule is missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-oldnode-"));
    try {
      const out = join(dir, "out");
      const b = spawnSync(process.execPath, [join(ROOT, "build", "build.mjs"), "--out", out], { encoding: "utf8", cwd: ROOT });
      assert.equal(b.status, 0, b.stderr);
      const pre = join(dir, "pre.cjs");
      writeFileSync(pre, "delete process.getBuiltinModule;");
      const input = JSON.stringify({ hookEventName: "preToolUse", sessionId: "old-node", cwd: dir, toolName: "bash", toolArgs: JSON.stringify({ command: "true" }) });
      const r = spawnSync(process.execPath, ["--require", pre, join(out, "hook.mjs"), "--agent", "copilot-cli"], { input, encoding: "utf8", env: { ...process.env, HOME: dir, USERPROFILE: dir } });
      assert.equal(r.status, 0, r.stderr.slice(-400));
      assert.ok(!r.stderr.includes("getBuiltinModule is not a function"), r.stderr.slice(-400));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// serial: sets process.env.HOME in before(); process.env is shared by every test in the file
describe("PRD-v2 section 10: kiro shell hook", () => {
  // D-HF-KIRO-SHELL-1. Kiro CLI V3 docs (kiro.dev/docs/cli/v3/hooks-migration/, updated 2026-10-10): matcher "shell"
  // selects the execute_bash tool, whose hook input is tool_name "execute_bash". Kiro CLI 2.x reference
  // (kiro.dev/docs/cli/2x-reference/): exit code 2 on preToolUse blocks the tool and STDERR is returned to the agent.
  // Kiro PostToolUse cannot replace output, so saving is PreToolUse deny + redirect to ctx_execute, text on stderr.
  const REPO = path.resolve(import.meta.dirname, "..");
  let root, repo, oldHome;
  before(() => {
    root = mkdtempSync(path.join(tmpdir(), "cm-kiro-shell-"));
    repo = path.join(root, "repo");
    mkdirSync(repo);
    execFileSync("git", ["init", "-q", repo]);
    writeFileSync(path.join(repo, "big.log"), "x".repeat(200_000));
    oldHome = process.env.HOME;
    process.env.HOME = root; process.env.USERPROFILE = root;
  });
  after(() => { process.env.HOME = oldHome; rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });

  test("kiro: execute_bash, execute_pwsh and shell are the native shell tools (D-N7-KIRO-1)", () => {
    assert.deepEqual(getAdapter("kiro").nativeTools.shell, ["execute_bash", "execute_pwsh", "shell"]);
  });

  test("kiro: the hook file registers PreToolUse and PostToolUse for @mcp and for shell", () => {
    const dir = path.join(root, "pkg");
    mkdirSync(dir, { recursive: true });
    generateManifests(dir);
    const k = JSON.parse(readFileSync(path.join(dir, "hooks", "kiro.json"), "utf8"));
    for (const trig of ["PreToolUse", "PostToolUse"]) {
      const m = k.hooks.filter((h) => h.trigger === trig).map((h) => h.matcher).sort();
      assert.deepEqual(m, ["@mcp", "shell"], trig);
    }
  });

  test("kiro: encode deny exits 2 with the reason on stderr and empty stdout", () => {
    const ev = { event: "PreToolUse", agent: "kiro", sessionId: "k", cwd: "/p" };
    assert.deepEqual(encode(ev, { kind: "deny", reason: "why" }), { stdout: "", stderr: "why", exitCode: 2 });
  });

  test("kiro: a native shell cat of a large file is denied with exit 2 and a ctx_execute redirect", async () => {
    const out = await handleHook("kiro", {
      hook_event_name: "PreToolUse", session_id: "s-kiro", cwd: repo,
      tool_name: "execute_bash", tool_input: { command: "cat big.log" },
    }, { HOME: root, USERPROFILE: root, PATH: process.env.PATH });
    assert.equal(out.exitCode, 2);
    assert.equal(out.stdout, "");
    assert.ok(out.stderr.includes("ctx_execute"), out.stderr);
  });

  test("kiro: the hook process writes the deny text to stderr and exits 2", () => {
    const r = spawnSync(process.execPath, [path.join(REPO, "src/entries/hook.ts"), "--agent", "kiro"], {
      input: JSON.stringify({ hook_event_name: "PreToolUse", session_id: "s-kiro2", cwd: repo, tool_name: "execute_bash", tool_input: { command: "cat big.log" } }),
      env: { HOME: root, USERPROFILE: root, PATH: process.env.PATH }, encoding: "utf8",
    });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stdout, "");
    assert.ok(r.stderr.includes("ctx_execute"), r.stderr);
  });
});

// serial: tests share the process environment
describe("PRD-v2 section 10: PreToolUse does no store work", () => {
  // D-CI-PERF-8: a PreToolUse hook call needs only the worktree. It must not create the data root (mkdir),
  // realpath it or hash the project key: each is an fs call or CPU on every tool call (D3 gate, windows-latest).
  const ROOT = join(import.meta.dirname, "..");

  test("PreToolUse hook call leaves the data root uncreated", () => {
    const home = mkdtempSync(join(tmpdir(), "cm-pre-nostore-"));
    try {
      const input = JSON.stringify({ hook_event_name: "PreToolUse", session_id: "s", cwd: home, tool_name: "Bash", tool_input: { command: "true" } });
      const r = spawnSync(process.execPath, [join(ROOT, "src", "entries", "hook.ts"), "--agent", "claude-code"], { input, encoding: "utf8", env: { PATH: process.env.PATH, HOME: home, USERPROFILE: home } });
      assert.equal(r.status, 0, r.stderr);
      assert.equal(existsSync(join(home, ".context-mode")), false, "hook created the data root on PreToolUse");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("resolveProject: store fields are computed on first read, with the same values", () => {
    const home = mkdtempSync(join(tmpdir(), "cm-pre-lazy-"));
    const work = join(home, "w");
    mkdirSync(work);
    try {
      const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
      process.env.HOME = home;
      process.env.USERPROFILE = home;
      try {
        const ctx = resolveProject("codex", { env: {}, argv: [], cwd: work });
        assert.equal(existsSync(join(home, ".context-mode")), false, "resolveProject created the data root");
        assert.equal(ctx.worktree, realpathSync.native(work));
        assert.match(ctx.projectKey, /^[0-9a-f]{16}$/);
        assert.equal(ctx.dbPath, join(ctx.projectDir, "context.db"));
        assert.equal(ctx.projectDir.startsWith(realpathSync.native(join(home, ".context-mode"))), true);
        assert.equal(ctx.projectKey, resolveProject("codex", { env: {}, argv: [], cwd: work }).projectKey);
      } finally {
        process.env.HOME = saved.HOME;
        process.env.USERPROFILE = saved.USERPROFILE;
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

// serial: tests share one temp repo from before()
describe("PRD-v2 section 10: replace on the live golden payload", () => {
  // Golden test for the main-agent Bash replace (D-M7-RL-1). The payload is a real PostToolUse stdin
  // captured live from Claude Code 2.1.303 (`seq 1 2000`, 8892 bytes of stdout), with session, cwd and
  // transcript paths made neutral. Claude Code 2.1.303 applies updatedToolOutput for Bash only when it
  // has Bash's output shape {stdout, stderr, interrupted}; a plain string is ignored and the model sees
  // the full output (live check in bench/RESULTS.md, "Replace live root cause").
  const ROOT = join(import.meta.dirname, "..");
  const ENTRY = join(ROOT, "src", "entries", "hook.ts");
  const GOLDEN = join(ROOT, "e2e", "fixtures", "claude-code", "2.1.303", "PostToolUse-Bash-large.json");
  let root;
  let repo;

  before(() => {
    root = mkdtempSync(join(tmpdir(), "cm-replace-golden-"));
    repo = join(root, "repo");
    mkdirSync(repo);
    execFileSync("git", ["init", "-q", repo]);
  });

  after(() => rmSync(root, { recursive: true, force: true }));

  test("D-M7-RL-1: real 2.1.303 Bash PostToolUse payload gives a Bash-shaped, much shorter updatedToolOutput", () => {
    const payload = JSON.parse(readFileSync(GOLDEN, "utf8"));
    payload.cwd = repo;
    payload.transcript_path = join(root, "transcript.jsonl");
    const full = payload.tool_response.stdout;
    assert.equal(Buffer.byteLength(full), 8892);
    const env = { PATH: process.env.PATH, HOME: root, USERPROFILE: root, CLAUDE_PROJECT_DIR: repo };
    const r = spawnSync(process.execPath, [ENTRY, "--agent", "claude-code"], { input: JSON.stringify(payload), cwd: repo, env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const hso = JSON.parse(r.stdout).hookSpecificOutput;
    assert.equal(hso.hookEventName, "PostToolUse");
    const out = hso.updatedToolOutput;
    // Bash's output shape: Claude Code drops a string here and the model sees the full output.
    assert.equal(typeof out, "object");
    for (const k of ["interrupted", "stderr", "stdout"]) assert.ok(k in out, k); // D-R33-CC-SHELL-1: host fields stay
    assert.equal(out.stderr, "");
    assert.equal(out.interrupted, false);
    assert.equal(typeof out.stdout, "string");
    // Far below the full output, and it names the indexed source so the model can search the rest.
    assert.ok(Buffer.byteLength(out.stdout) * 10 < Buffer.byteLength(full), `replaced ${Buffer.byteLength(out.stdout)} bytes`);
    assert.ok(out.stdout.includes('source:"s'));
    assert.ok(out.stdout.includes("ctx_search("));
  });
});

// serial: tests set process.env.HOME
describe("PRD-v2 section 10: saving decision per host (ADR-0020)", () => {
  // Spec: docs/architecture/adr/0020-hooks-and-skills-on-every-agent.md decision 4 and the "Saving" column. Per host, the
  // dispatch uses the strongest effect the host allows: replace (R) on claude-code and pi; deny + redirect (D) to
  // the ctx tool on PreToolUse everywhere else. One effect per host, no fallback.
  const SAVING = {
    "claude-code": "R", codex: "D", gemini: "R", qwen: "D", "copilot-cli": "R",
    vscode: "D", kiro: "D", zcode: "D", pi: "R", opencode: "R", omp: "R", // omp R: Pi tool_result rewrite (ADR-0026); opencode R: D-R54-OC-REPLACE-1 (#1347)
  };
  // D-M3-F-9: a hook or detached write keeps its DB handle open by design (A21), and Windows cannot delete
  // an open file, so temp cleanup there is best-effort. The assertions are unchanged.
  function rmTemp(dir) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch (err) {
      if (process.platform !== "win32" || err.code !== "EPERM") throw err;
    }
  }

  const CURL = "curl -s https://x.io/a.json";

  test("ADR-0020: every row has exactly one saving effect and it matches the ADR table", () => {
    assert.deepEqual(ADAPTERS.map((r) => r.id).sort(), Object.keys(SAVING).sort());
    for (const r of ADAPTERS) assert.equal(hasReplace(r) ? "R" : "D", SAVING[r.id], r.id);
  });

  for (const id of Object.keys(SAVING)) {
    test(`ADR-0020: ${id} saving decision for a large-output shell call is ${SAVING[id]}`, async (t) => {
      const dir = mkdtempSync(path.join(tmpdir(), "cm-saving-"));
      t.after(() => rmSync(dir, { recursive: true, force: true }));
      const row = getAdapter(id);
      const ev = { event: "PreToolUse", agent: id, sessionId: "s1", cwd: dir,
        tool: { name: "Bash", canonicalName: "Bash", input: { command: CURL } } };
      const d = decide(ev, row, []);
      if (SAVING[id] === "R") {
        assert.notEqual(d.kind, "deny", id + ": a replace host runs the call and replaces the output after");
        return;
      }
      assert.equal(d.kind, "deny", id);
      assert.ok(d.reason.includes(row.toolNamePrefix + "ctx_execute"), id + " redirect names " + row.toolNamePrefix + "ctx_execute");
      const mod = await import(`../src/adapters/${id}.ts`);
      const out = mod.encode(ev, d);
      const blocks = out.exitCode === 2 || /deny|block/i.test(out.stdout);
      assert.ok(blocks, id + " encode blocks the call: " + JSON.stringify(out).slice(0, 200));
      // kiro: exit 2 returns STDERR to the agent (D-HF-KIRO-SHELL-1); every other host reads stdout.
      const seen = id === "kiro" ? out.stderr : out.stdout;
      assert.ok(seen.includes("ctx_execute"), id + " the host sees the redirect");
    });
  }

  // D-HA-GEMINI-NAMES-1 + D-HA-GEMINI-REPLACE-1: a real Gemini AfterTool payload (native run_shell_command, large
  // llmContent) goes through the hook entry and comes back as decision deny whose reason replaces the result: a short
  // selection plus the ctx_search line, far below the raw size, with the whole output indexed.
  test("ADR-0020: gemini AfterTool run_shell_command with a large output is replaced (decision deny + reason)", async (t) => {
    const root = mkdtempSync(path.join(tmpdir(), "cm-saving-"));
    const oldHome = process.env.HOME;
    process.env.HOME = root; process.env.USERPROFILE = root;
    t.after(() => { process.env.HOME = oldHome; rmTemp(root); });
    const repo = path.join(root, "repo");
    mkdirSync(path.join(repo, ".git"), { recursive: true });
    const lines = [];
    for (let i = 0; i < 4000; i++) lines.push("line " + i + (i === 3001 ? " FATAL disk quota code=QX-7731-ZETA" : " filler words here"));
    const big = lines.join("\n") + "\n";
    const { handleHook } = await import("../src/core/hooks/dispatch.ts");
    const out = await handleHook("gemini", { session_id: "g1", transcript_path: "/tmp/t.json", cwd: repo, hook_event_name: "AfterTool",
      timestamp: "2026-10-25T00:00:00.000Z", tool_name: "run_shell_command", tool_input: { command: "cat logs/app.log", description: "FATAL" },
      tool_response: { llmContent: big, returnDisplay: big } }, { HOME: root, USERPROFILE: root, PATH: process.env.PATH });
    assert.equal(out.exitCode, 0);
    const j = JSON.parse(out.stdout);
    assert.equal(j.decision, "deny");
    assert.ok(Buffer.byteLength(j.reason) < Buffer.byteLength(big) / 2, "replaced text is under half the raw output");
    assert.ok(j.reason.includes("ctx_search("), "the replace names ctx_search for the rest");
  });
});

// serial: tests set process.env.HOME
describe("PRD-v2 section 10: saving on live payload shapes", () => {
  // Spec: docs/architecture/adr/0020-hooks-and-skills-on-every-agent.md decision 4 (every agent saves, one effect per host).
  // Live probe failures of 2026-10-26 (D-HA-QWEN-DUMP-1, D-HA-COPILOT-NAMES-1, D-HA-COPILOT-REPLACE-1, D-HA-PI-PROJECT-1):
  // a `cat` of a large log reached the model whole on qwen 0.26.1, copilot-cli 1.0.103 and pi 1.4.0.
  // Payloads are the host's documented shapes: qwen hooks doc (Claude shape, run_shell_command), copilot SDK
  // types.d.ts (toolName "bash", toolResult {resultType, textResultForLlm}; out modifiedResult), pi 1.4.0
  // dist/core/extensions/types.d.ts (tool_call / tool_result, toolName "bash" / "read").
  // D-M3-F-9: a hook or detached write keeps its DB handle open by design (A21), and Windows cannot delete
  // an open file, so temp cleanup there is best-effort. The assertions are unchanged.
  function rmTemp(dir) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch (err) {
      if (process.platform !== "win32" || err.code !== "EPERM") throw err;
    }
  }

  function bigLog() {
    const lines = [];
    for (let i = 0; i < 4000; i++) lines.push("line " + i + (i === 3001 ? " FATAL disk quota code=QX-7731-ZETA" : " filler words here"));
    return lines.join("\n") + "\n";
  }

  function sandbox(t) {
    const root = mkdtempSync(path.join(tmpdir(), "cm-live-shape-"));
    const oldHome = process.env.HOME;
    process.env.HOME = root; process.env.USERPROFILE = root;
    t.after(() => { process.env.HOME = oldHome; rmTemp(root); });
    const repo = path.join(root, "repo");
    mkdirSync(path.join(repo, ".git"), { recursive: true });
    writeFileSync(path.join(repo, ".git", "HEAD"), "ref: refs/heads/main\n");
    mkdirSync(path.join(repo, "logs"));
    const big = bigLog();
    writeFileSync(path.join(repo, "logs", "app.log"), big);
    return { root, repo, big, env: { HOME: root, USERPROFILE: root, PATH: process.env.PATH } };
  }

  test("qwen PreToolUse run_shell_command `cat <large file>` is denied with the ctx_execute redirect (no replace on qwen)", async (t) => {
    const { repo, env } = sandbox(t);
    const out = await handleHook("qwen", { session_id: "q1", transcript_path: "/tmp/t.json", cwd: repo, hook_event_name: "PreToolUse",
      permission_mode: "default", tool_name: "run_shell_command", tool_input: { command: "cat logs/app.log" }, tool_use_id: "u1" }, env);
    assert.equal(out.exitCode, 0);
    const j = JSON.parse(out.stdout);
    assert.equal(j.hookSpecificOutput.permissionDecision, "deny");
    const abs = path.join(repo, "logs", "app.log");
    assert.equal(j.hookSpecificOutput.permissionDecisionReason, READ_DENY_MESSAGE(abs, statSync(abs).size, getAdapter("qwen").toolNamePrefix));
  });

  test("copilot-cli preToolUse with the host's lowercase `bash` tool reaches the shell rules", async (t) => {
    const { repo, env } = sandbox(t);
    const out = await handleHook("copilot-cli", { hookEventName: "preToolUse", sessionId: "c1", timestamp: 1, cwd: repo,
      toolName: "bash", toolArgs: { command: "curl -s https://x.io/a.json" } }, env);
    assert.equal(out.exitCode, 0);
    const d = copilotDecode({ hookEventName: "preToolUse", sessionId: "c1", cwd: repo, toolName: "bash", toolArgs: { command: "ls" } });
    assert.equal(d.tool.canonicalName, "Bash");
    // copilot-cli has a replace channel (modifiedResult), so the size-guess curl deny does not run: the call runs, then is replaced.
    assert.equal(out.stdout, "");
  });

  test("copilot-cli postToolUse with a large bash result is replaced through modifiedResult", async (t) => {
    const { repo, big, env } = sandbox(t);
    const out = await handleHook("copilot-cli", { hookEventName: "postToolUse", sessionId: "c1", timestamp: 1, cwd: repo,
      toolName: "bash", toolArgs: { command: "cat logs/app.log", description: "FATAL" },
      toolResult: { resultType: "success", textResultForLlm: big } }, env);
    assert.equal(out.exitCode, 0);
    const j = JSON.parse(out.stdout);
    assert.equal(j.modifiedResult.resultType, "success");
    assert.ok(Buffer.byteLength(j.modifiedResult.textResultForLlm) < Buffer.byteLength(big) / 2, "replaced text is under half the raw output");
    assert.ok(j.modifiedResult.textResultForLlm.includes("ctx_search("), "the replace names ctx_search for the rest");
  });

  test("copilot-cli snake_case PostToolUse reads tool_result.text_result_for_llm", () => {
    const ev = copilotDecode({ hook_event_name: "PostToolUse", session_id: "c1", cwd: "/tmp", tool_name: "bash", tool_input: {},
      tool_result: { result_type: "success", text_result_for_llm: "abc" } });
    assert.deepEqual(ev.result, { isError: false, bytes: 3, text: "abc" });
    const failed = copilotDecode({ hook_event_name: "PostToolUse", session_id: "c1", cwd: "/tmp", tool_name: "bash", tool_input: {},
      tool_result: { result_type: "failure", text_result_for_llm: "boom" } });
    assert.equal(failed.result.isError, true);
  });

  async function piHandlers(repo) {
    const { default: piExtension } = await import("../src/entries/pi.ts");
    const handlers = {};
    piExtension({ on: (e, h) => { handlers[e] = h; }, registerTool: () => {} });
    const ctx = { cwd: repo, sessionManager: { getSessionId: () => "p1" } };
    await handlers.before_agent_start({ systemPrompt: "base" }, ctx);
    return { handlers, ctx };
  }

  test("pi tool_call `read` of a large file is blocked with the ctx_execute redirect", async (t) => {
    const { repo } = sandbox(t);
    const { handlers, ctx } = await piHandlers(repo);
    const r = await handlers.tool_call({ type: "tool_call", toolCallId: "c2", toolName: "read", input: { path: "logs/app.log" } }, ctx);
    assert.equal(r?.block, true);
    assert.ok(r.reason.includes("ctx_execute"));
  });

  test("pi tool_result of a large bash output is replaced (content and details)", async (t) => {
    const { repo, big } = sandbox(t);
    const { handlers, ctx } = await piHandlers(repo);
    const input = { command: "cat logs/app.log" };
    const pre = await handlers.tool_call({ type: "tool_call", toolCallId: "c1", toolName: "bash", input }, ctx);
    assert.equal(pre, undefined, "pi has replace: the bash call runs");
    const r = await handlers.tool_result({ type: "tool_result", toolCallId: "c1", toolName: "bash", input,
      content: [{ type: "text", text: big }], isError: false, details: undefined }, ctx);
    assert.ok(r !== undefined, "the large result is replaced");
    const text = r.content[0].text;
    assert.ok(Buffer.byteLength(text) < Buffer.byteLength(big) / 2, "replaced text is under half the raw output");
    assert.ok(text.includes("ctx_search("));
  });

  // #1450: "pi: skill-load exemption is case-sensitive; hosts registering the skill tool as lowercase `skill` get an
  // 800 B digest for every skill over 4 KB". A pi host (DSH via pi2dsh) registers `name: "skill"`; the pi adapter maps
  // it to the canonical Skill (D-1404-SKILL-LOAD-1), so the load reaches the model whole. A bash result still replaces.
  test("#1450: a pi tool_result of a lowercase `skill` load over the trigger reaches the model whole; bash still replaces", async (t) => {
    const { repo, big } = sandbox(t);
    const { handlers, ctx } = await piHandlers(repo);
    const body = "# Skill: dsh-pre-push-checks\n" + big;
    assert.ok(Buffer.byteLength(body) > REPLACE_TRIGGER_BYTES);
    const input = { name: "dsh-pre-push-checks" };
    const skill = await handlers.tool_result({ type: "tool_result", toolCallId: "c1450s", toolName: "skill", input,
      content: [{ type: "text", text: body }], isError: false, details: undefined }, ctx);
    assert.equal(skill, undefined, "the skill body is left as the host made it");
    const shell = await handlers.tool_result({ type: "tool_result", toolCallId: "c1450b", toolName: "bash", input: { command: "cat skill.md" },
      content: [{ type: "text", text: body }], isError: false, details: undefined }, ctx);
    assert.ok(shell !== undefined && shell.content[0].text.includes("ctx_search("), "a bash output of the same size still gets the pointer");
    assert.ok(Buffer.byteLength(shell.content[0].text) < Buffer.byteLength(body) / 2, "savings stay: bash output shrinks");
  });

  // D-R41-READ-OFFSET-1 (#1314): every replace host's own bounded read reaches the model whole. Payloads: pi 1.4.0 read
  // {path, offset, limit}; gemini-cli 0.65.0 read_file {file_path, offset, limit}; copilot-cli view {path, view_range}.
  test("pi tool_result of a bounded `read` (offset/limit) is not replaced (#1314)", async (t) => {
    const { repo, big } = sandbox(t);
    const { handlers, ctx } = await piHandlers(repo);
    const input = { path: "logs/app.log", offset: 1, limit: 4000 };
    const r = await handlers.tool_result({ type: "tool_result", toolCallId: "c3", toolName: "read", input,
      content: [{ type: "text", text: big }], isError: false, details: undefined }, ctx);
    assert.equal(r, undefined);
  });

  // #1392: OMP 18.21.0 read has `path` only, with the line range inline (src/tools/read.ts:899-901, read-selector.ts
  // parseSel: :N, :N-M, :N+K, :N-, :-N, comma lists, :raw before or after). A ranged path is the user's own window
  // (D-R41-READ-OFFSET-1); a path with no range (bare, :raw alone, a drive letter) is a full read and stays replaced.
  async function ompHandlers(repo) {
    const { hostExtension } = await import("../src/entries/pi.ts");
    const handlers = {};
    hostExtension({ on: (e, h) => { handlers[e] = h; }, registerTool: () => {} }, "omp");
    const ctx = { cwd: repo, sessionManager: { getSessionId: () => "o1" } };
    await handlers.before_agent_start({ systemPrompt: ["base"] }, ctx);
    return { handlers, ctx };
  }

  test("omp tool_result of a `read` with a line range in the path is not replaced (#1392)", async (t) => {
    const { repo, big } = sandbox(t);
    const { handlers, ctx } = await ompHandlers(repo);
    const ranged = ["logs/app.log:50-120", "logs/app.log:50+40", "logs/app.log:50", "logs/app.log:50-", "logs/app.log:-60",
      "logs/app.log:5-16,960-973", "logs/app.log:2-4:raw", "logs/app.log:raw:2-4", "D:/x/app.log:50-120"];
    const whole = [];
    for (const p of ranged) {
      const r = await handlers.tool_result({ type: "tool_result", toolCallId: "r-" + p, toolName: "read", input: { path: p },
        content: [{ type: "text", text: big }], isError: false, details: undefined }, ctx);
      if (r === undefined) whole.push(p);
    }
    assert.deepEqual(whole, ranged, "every ranged read reaches the model whole");
  });

  test("omp tool_result of a full `read` (no range in the path) is still replaced (#1392)", async (t) => {
    const { repo, big } = sandbox(t);
    const { handlers, ctx } = await ompHandlers(repo);
    for (const p of ["logs/app.log", "logs/app.log:raw", "D:/x/app.log", "D:\\x\\app.log", "logs/app.log:img", "logs/v1:2/app.log"]) {
      const r = await handlers.tool_result({ type: "tool_result", toolCallId: "f-" + p, toolName: "read", input: { path: p },
        content: [{ type: "text", text: big }], isError: false, details: undefined }, ctx);
      assert.ok(r !== undefined, p + " is replaced");
      assert.ok(Buffer.byteLength(r.content[0].text) < Buffer.byteLength(big) / 2, p + ": replaced text is under half the raw output");
    }
  });

  // #1444: omp spills a long bash output to its own artifact store and tells the model to `read local://N.log` for the
  // full text; omp pages that read at 300 lines itself. That host read reaches the model whole on the omp row only
  // (like D-R48-OWN-FILE-1 and D-1404-SKILL-LOAD-1); the bash call that wrote the spill still gets the pointer.
  test("[#1661] D-1661-OMP-STATUS-1: withStatus never makes a preview longer, never drops an output line and shows the state at most once", () => {
    let seed = 1661;
    const rnd = (n) => Math.floor((seed = (seed * 48271) % 2147483647) / 2147483647 * n);
    let shown = 0;
    for (let k = 0; k < 2000; k++) {
      const id = "job-" + "x".repeat(rnd(28));
      const status = { line: JOB_RUNNING_LINE(id), seen: ["ackgrounded as " + id, "ackgrounded as job " + id] };
      const notice = rnd(4) === 0 ? ["[backgrounded as " + id + ", deadline 300s total]"] : [];
      const lines = [...Array.from({ length: rnd(5) }, () => ["", "same line", "wörd " + rnd(9), "ERROR " + "e".repeat(rnd(60))][rnd(4)]), ...notice].join("\n");
      const [intent, asked] = ["c".repeat(1 + rnd(300)), rnd(2) === 0 ? "" : "asked words"];
      const pointer = REPLACE_HANDLE_LINE(intent, "s1", 9000, "", asked);
      const preview = (rnd(2) === 0 ? "400 lines, 1 rare:\n" : "") + (lines === "" ? "" : lines + "\n") + pointer;
      const out = withStatus(preview, lines, status, [pointer, ...SHORT_HANDLE_LINES(intent, "s1", 9000, "", asked)]);
      const got = out.split("\n");
      assert.ok(Buffer.byteLength(out) <= Buffer.byteLength(preview), out + "\n--- against\n" + preview);
      for (const line of lines.split("\n")) if (line !== "") assert.ok(got.includes(line), "lost " + line + "\n" + out);
      if (notice.length > 0) assert.equal(out, preview, "OMP's own notice is in view");
      else if (out !== preview) { shown++; assert.equal(got.filter((l) => l === status.line).length, 1, out); }
      assert.ok(got.at(-1).startsWith("Cut") && got.at(-1).includes("ctx_search({queries:["), out);
    }
    assert.ok(shown > 1000, "the state showed in " + shown + " previews");
  });

  // #1684 (OMP 19.9.1, 2.2.26): omp cut a long read itself (tools/read.ts: details.truncation and details.meta.truncation,
  // then "[Showing lines 1-440 of 880. Use :441- to continue]" at the end of the text), and the replace said "Cut, stored
  // whole ... (all 440 lines)" with nothing that the file goes on: the preview may cut OMP's notice. The state line of
  // D-1661-OMP-STATUS-1 now carries it: OMP's own notice when the text has it, else the range from details.
  test("[#1684] D-1684-OMP-READ-PART-1: a read omp cut itself says the file goes on, once, in no more bytes; a whole read is unchanged", async (t) => {
    const { repo } = sandbox(t);
    const { handlers, ctx } = await ompHandlers(repo);
    const records = Array.from({ length: 880 }, (_, i) => "sample " + (i + 1) + " payload");
    const body = records.slice(0, 440).join("\n");
    const stats = { truncated: true, truncatedBy: "lines", totalLines: 880, outputLines: 440, totalBytes: Buffer.byteLength(records.join("\n")), outputBytes: Buffer.byteLength(body) };
    const meta = { truncation: { ...stats, direction: "head", shownRange: { start: 1, end: 440 }, nextOffset: 441 } };
    const notice = "[Showing lines 1-440 of 880. Use :441- to continue]";
    const read = async (id, text, details) => {
      const r = await handlers.tool_result({ type: "tool_result", toolCallId: id, toolName: "read", input: { path: id + ".md" },
        content: [{ type: "text", text }], isError: false, details }, ctx);
      assert.ok(r !== undefined, id + " is replaced");
      return r.content[0].text;
    };
    const whole = await read("complete", body, {});
    const part = await read("partial", body, { truncation: stats, meta });
    const footer = await read("footer", body + "\n\n" + notice, { truncation: stats, meta });
    const control = await read("control", body + "\n\n" + notice, {});
    assert.ok(!whole.includes("880") && !whole.includes("file part"), whole);
    const count = (out, line) => out.split("\n").filter((l) => l === line).length;
    const cut = (out) => out.split("\n").at(-1);
    assert.ok(cut(part).startsWith("Cut. Call ") && cut(part).endsWith(" (lines 1-440 of 880)"), part);
    assert.ok(cut(footer).startsWith("Cut. Call ") && cut(footer).endsWith(" (lines 1-440 of 880)"), footer);
    assert.ok(!part.includes("stored whole") && !footer.includes("stored whole"), "a part of the file is not called whole");
    assert.ok(count(footer, notice) <= 1, footer);
    assert.ok(Buffer.byteLength(part) <= Buffer.byteLength(whole.replace("complete", "partial")), part + "\n--- against\n" + whole);
    assert.ok(Buffer.byteLength(footer) <= Buffer.byteLength(control.replace("control", "footer")), footer + "\n--- against\n" + control);
    for (const out of [part, footer]) {
      assert.ok(out.split("\n").at(-1).startsWith("Cut") && out.includes("ctx_search({queries:["), out);
      for (const line of out.split("\n")) if (line.startsWith("sample ")) assert.ok(records.slice(0, 440).includes(line), "no line made up: " + line);
    }
  });

  test("omp tool_result of a `read` of its own local:// spill reaches the model whole; bash still replaces (#1444)", async (t) => {
    const { repo, big } = sandbox(t);
    const { handlers, ctx } = await ompHandlers(repo);
    const replaced = [];
    for (const p of ["local://9.log", "local://12.log"]) {
      const r = await handlers.tool_result({ type: "tool_result", toolCallId: "l-" + p, toolName: "read", input: { path: p },
        content: [{ type: "text", text: big }], isError: false, details: undefined }, ctx);
      if (r !== undefined) replaced.push(p);
    }
    assert.deepEqual(replaced, [], "an omp local:// spill read reaches the model whole");
    const b = await handlers.tool_result({ type: "tool_result", toolCallId: "b-1444", toolName: "bash", input: { command: "cat logs/app.log" },
      content: [{ type: "text", text: big }], isError: false, details: undefined }, ctx);
    assert.ok(b !== undefined && Buffer.byteLength(b.content[0].text) < Buffer.byteLength(big) / 2, "the bash call is still replaced");
  });

  test("pi tool_result of a `read` of a local:// path is still replaced: the rule is on the omp row only (#1444)", async (t) => {
    const { repo, big } = sandbox(t);
    const { hostExtension } = await import("../src/entries/pi.ts");
    const handlers = {};
    hostExtension({ on: (e, h) => { handlers[e] = h; }, registerTool: () => {} }, "pi");
    const ctx = { cwd: repo, sessionManager: { getSessionId: () => "p1444" } };
    await handlers.before_agent_start({ systemPrompt: ["base"] }, ctx);
    const r = await handlers.tool_result({ type: "tool_result", toolCallId: "pl-1", toolName: "read", input: { path: "local://9.log" },
      content: [{ type: "text", text: big }], isError: false, details: undefined }, ctx);
    assert.ok(r !== undefined && Buffer.byteLength(r.content[0].text) < Buffer.byteLength(big) / 2, "pi local:// read is replaced");
  });

  // #1662: omp loads a skill by `read skill://<name>` (omp docs/skills.md: skill://<name> is that skill's SKILL.md,
  // skill://<name>/<path> a file in its dir, skill://<namespace>/<name> a namespaced skill). D-1404-SKILL-LOAD-1 and
  // D-R48-OWN-FILE-1 let a loaded skill and an own SKILL.md through whole; the skill:// read got the pointer. On the omp
  // row a skill:// read of a skill or a Markdown file in it now reaches the model whole; a script in the skill dir, a
  // plain read and every Pi read keep the replace.
  test("omp tool_result of a `read` of skill://<name> or a Markdown file in it reaches the model whole; scripts and plain reads still replace (#1662)", async (t) => {
    const { repo, big } = sandbox(t);
    const { handlers, ctx } = await ompHandlers(repo);
    const read = (id, path) => handlers.tool_result({ type: "tool_result", toolCallId: id, toolName: "read", input: { path },
      content: [{ type: "text", text: big }], isError: false, details: undefined }, ctx);
    const replaced = [];
    for (const p of ["skill://demo", "skill://team/demo", "skill://demo/SKILL.md", "skill://demo/references/check.md", "skill://demo/references/CHECK.MD"]) {
      if ((await read("s-" + p, p)) !== undefined) replaced.push(p);
    }
    assert.deepEqual(replaced, [], "a skill:// read of a skill or its Markdown reaches the model whole");
    for (const p of ["skill://demo/scripts/run.py", "skill://demo/data/table.csv", "notes.md", "docs/skill.md"]) {
      const r = await read("k-" + p, p);
      assert.ok(r !== undefined && Buffer.byteLength(r.content[0].text) < Buffer.byteLength(big) / 2, p + " is still replaced");
    }
  });

  test("pi tool_result of a `read` of a skill:// path is still replaced: the rule is on the omp row only (#1662)", async (t) => {
    const { repo, big } = sandbox(t);
    const { hostExtension } = await import("../src/entries/pi.ts");
    const handlers = {};
    hostExtension({ on: (e, h) => { handlers[e] = h; }, registerTool: () => {} }, "pi");
    const ctx = { cwd: repo, sessionManager: { getSessionId: () => "p1662" } };
    await handlers.before_agent_start({ systemPrompt: ["base"] }, ctx);
    const r = await handlers.tool_result({ type: "tool_result", toolCallId: "ps-1", toolName: "read", input: { path: "skill://demo" },
      content: [{ type: "text", text: big }], isError: false, details: undefined }, ctx);
    assert.ok(r !== undefined && Buffer.byteLength(r.content[0].text) < Buffer.byteLength(big) / 2, "pi skill:// read is replaced");
  });

  // D-0027-LOSTBET-1 case b on the omp row (#1446): a ranged read written in the path (D-1392-OMP-RANGE-1) after a
  // replaced full read of the same file is a lost bet, the same as an offset/limit read. The next full read of that
  // file in the session passes whole up to OUTPUT_CAP. Repro on main 285ae98b and npm 2.2.6: it was replaced again.
  test("omp: a ranged `read` (path:N-M) after a replaced full read marks the lost bet; the next full read passes whole (#1446)", async (t) => {
    const { repo } = sandbox(t);
    let big = "";
    for (let i = 0; Buffer.byteLength(big) < REPLACE_TRIGGER_BYTES * 2; i++) big += "line " + i + " notes rule text alpha beta gamma\n";
    assert.ok(Buffer.byteLength(big) > REPLACE_TRIGGER_BYTES && Buffer.byteLength(big) <= OUTPUT_CAP, "the file is a replace candidate under OUTPUT_CAP");
    writeFileSync(path.join(repo, "logs", "notes.md"), big);
    const { handlers, ctx } = await ompHandlers(repo);
    const read = (id, p) => handlers.tool_result({ type: "tool_result", toolCallId: id, toolName: "read", input: { path: p },
      content: [{ type: "text", text: big }], isError: false, details: undefined }, ctx);
    assert.ok((await read("lb1", "logs/notes.md")) !== undefined, "the first full read is a bet: replaced");
    assert.equal(await read("lb2", "logs/notes.md:1-120"), undefined, "the ranged read reaches the model whole (D-1392-OMP-RANGE-1)");
    assert.equal(await read("lb3", "logs/notes.md"), undefined, "the bet on logs/notes.md was lost: the next full read passes whole");
  });

  // #1507 (@dennisme, ADR-0027 D3 and FR5, D-0027-LOSTBET-1 case a): the issue's own flow on the pi and omp entries. A
  // whole `read` of a relative path is replaced; the agent calls the registered ctx_search tool with the call the stub
  // names (queries:[""] in order) and gets the whole file back; the file changes; the next whole read of it in the
  // session passes whole. Repro on npm 2.2.18 and main d3cd0761 (tickets r136-1507): it was replaced again.
  test("pi and omp: an ordered ctx_search read-back of a replaced whole `read` marks the file; the next whole read passes whole (#1507)", async (t) => {
    const { repo } = sandbox(t);
    let big = "";
    for (let i = 0; Buffer.byteLength(big) < REPLACE_TRIGGER_BYTES * 2; i++) big += "row " + i + " read-back payload alpha beta gamma\n";
    assert.ok(Buffer.byteLength(big) > REPLACE_TRIGGER_BYTES && Buffer.byteLength(big) <= OUTPUT_CAP, "the file is a replace candidate under OUTPUT_CAP");
    const { hostExtension } = await import("../src/entries/pi.ts");
    const got = {};
    for (const agent of ["pi", "omp"]) {
      const file = path.join("logs", "big-" + agent + ".txt");
      writeFileSync(path.join(repo, file), big);
      const handlers = {};
      const tools = {};
      hostExtension({ on: (e, h) => { handlers[e] = h; }, registerTool: (tool) => { tools[tool.name] = tool; } }, agent);
      assert.equal(typeof tools.ctx_search?.execute, "function", agent + ": the entry registers ctx_search");
      const ctx = { cwd: repo, sessionManager: { getSessionId: () => "s-1507-" + agent } };
      const read = async (id) => {
        const input = { path: file };
        await handlers.tool_call({ type: "tool_call", toolCallId: id, toolName: "read", input }, ctx);
        const text = readFileSync(path.join(repo, file), "utf8");
        return handlers.tool_result({ type: "tool_result", toolCallId: id, toolName: "read", input, content: [{ type: "text", text }], isError: false, details: undefined }, ctx);
      };
      await handlers.before_agent_start({ systemPrompt: agent === "omp" ? ["base"] : "base", prompt: "Read the file in full" }, ctx);
      const first = await read("functions.read:1");
      assert.ok(first !== undefined && Buffer.byteLength(first.content[0].text) < Buffer.byteLength(big) / 2, agent + ": the first whole read is a bet: replaced");
      const line = first.content[0].text.split("\n").find((l) => l.includes('ctx_search({queries:[""], source:'));
      assert.ok(line !== undefined, agent + ": the stub names the ordered read: " + first.content[0].text.slice(-300));
      const at = line.indexOf("source:") + 8;
      const back = await tools.ctx_search.execute("functions.ctx_search:2", { queries: [""], source: line.slice(at, line.indexOf('"', at)) }, undefined);
      const reply = back.content[0].text;
      const stored = Buffer.byteLength(big) - 1; // the chunker keeps no final line end (D-1372-ORDERED-READ-1)
      assert.ok(reply.startsWith("Source ") && reply.includes(" in order, bytes 0-" + stored + " of " + stored + ":"), agent + ": the read-back gives the whole file: " + reply.slice(0, 200));
      await handlers.agent_end?.({}, ctx);
      appendFileSync(path.join(repo, file), "END2\n");
      await handlers.before_agent_start({ systemPrompt: agent === "omp" ? ["base"] : "base", prompt: "read it again" }, ctx);
      const second = await read("functions.read:4");
      got[agent] = second === undefined ? "whole" : "cut " + Buffer.byteLength(second.content[0].text) + " B";
    }
    assert.deepEqual(got, { pi: "whole", omp: "whole" }, "the bet on the file was lost in the session: the next whole read passes whole");
  });

  test("gemini AfterTool of a bounded read_file (offset/limit) is not replaced (#1314)", async (t) => {
    const { repo, big, env } = sandbox(t);
    const out = await handleHook("gemini", { session_id: "g1", transcript_path: "", cwd: repo, hook_event_name: "AfterTool", timestamp: "2026-11-05T00:00:00Z",
      tool_name: "read_file", tool_input: { file_path: path.join(repo, "logs", "app.log"), offset: 0, limit: 4000 }, tool_response: { llmContent: big, returnDisplay: big } }, env);
    assert.deepEqual(out, { stdout: "", exitCode: 0 });
  });

  // D-R47-READ-MEDIA-1 (#1321, #1324): an image read result is an image block, never a ctx_search pointer.
  // gemini-cli fileUtils.ts: read_file of an image returns llmContent {inlineData: {data, mimeType}}; pi read returns
  // [{type:"text", text:"Read image file [image/png]"}, {type:"image", data, mimeType}] (pi-mono read.ts).
  test("gemini AfterTool of an image read_file (inlineData) is not replaced (#1321)", async (t) => {
    const { repo, env } = sandbox(t);
    const data = Buffer.alloc(51571, 7).toString("base64");
    for (const llmContent of [{ inlineData: { data, mimeType: "image/png" } }, [{ text: "x" }, { inlineData: { data, mimeType: "image/png" } }]]) {
      const out = await handleHook("gemini", { session_id: "g2", transcript_path: "", cwd: repo, hook_event_name: "AfterTool", timestamp: "2026-11-07T00:00:00Z",
        tool_name: "read_file", tool_input: { file_path: path.join(repo, "shot.png") }, tool_response: { llmContent, returnDisplay: "Read image file: shot.png" } }, env);
      assert.deepEqual(out, { stdout: "", exitCode: 0 });
    }
  });

  test("pi tool_result of an image `read` is not replaced (#1324)", async (t) => {
    const { repo } = sandbox(t);
    const { handlers, ctx } = await piHandlers(repo);
    const input = { path: "shot.png" };
    const r = await handlers.tool_result({ type: "tool_result", toolCallId: "c4", toolName: "read", input,
      content: [{ type: "text", text: "Read image file [image/png]" }, { type: "image", data: Buffer.alloc(51571, 7).toString("base64"), mimeType: "image/png" }], isError: false, details: undefined }, ctx);
    assert.equal(r, undefined);
  });

  test("copilot-cli postToolUse of a bounded `view` (view_range) is not replaced (#1314)", async (t) => {
    const { repo, big, env } = sandbox(t);
    const out = await handleHook("copilot-cli", { hookEventName: "postToolUse", sessionId: "c1", timestamp: 1, cwd: repo,
      toolName: "view", toolArgs: { path: path.join(repo, "logs", "app.log"), view_range: [1, 4000] },
      toolResult: { resultType: "success", textResultForLlm: big } }, env);
    assert.deepEqual(out, { stdout: "", exitCode: 0 });
    const d = copilotDecode({ hookEventName: "preToolUse", sessionId: "c1", cwd: repo, toolName: "view", toolArgs: { path: "a", view_range: [3, 9] } });
    assert.deepEqual(d.tool.input, { path: "a", view_range: [3, 9], offset: 3, limit: 7 });
  });

  // D-HQ-COPILOT-EVENT-1: the documented copilot-cli payload has no hookEventName; the hook must still save.
  test("copilot-cli documented postToolUse payload (no hookEventName) is replaced through modifiedResult", async (t) => {
    const { repo, big, env } = sandbox(t);
    const out = await handleHook("copilot-cli", { sessionId: "c1", timestamp: 1, cwd: repo,
      toolName: "bash", toolArgs: JSON.stringify({ command: "cat logs/app.log" }),
      toolResult: { resultType: "success", textResultForLlm: big } }, env);
    assert.equal(out.exitCode, 0);
    const j = JSON.parse(out.stdout);
    assert.equal(j.modifiedResult.resultType, "success");
    assert.ok(Buffer.byteLength(j.modifiedResult.textResultForLlm) < Buffer.byteLength(big) / 2, "replaced text is under half the raw output");
    assert.ok(j.modifiedResult.textResultForLlm.includes("ctx_search("), "the replace names ctx_search for the rest");
  });

  // D-HA-GEMINI-DUMP-1: gemini-cli 0.65.0 docs/hooks/reference.md BeforeTool: decision "deny" stops the tool and the
  // reason goes to the agent. A one-file shell dump over the cap is stopped before it runs, as on every other deny host.
  test("gemini BeforeTool run_shell_command `cat <large file>` is denied before it runs, with the prefixed ctx_execute redirect", async (t) => {
    const { repo, env } = sandbox(t);
    const out = await handleHook("gemini", { session_id: "g1", transcript_path: "", cwd: repo, hook_event_name: "BeforeTool",
      timestamp: "2026-10-26T00:00:00Z", tool_name: "run_shell_command", tool_input: { command: "cat logs/app.log" } }, env);
    assert.equal(out.exitCode, 0);
    const j = JSON.parse(out.stdout);
    assert.equal(j.decision, "deny");
    const abs = path.join(repo, "logs", "app.log");
    assert.equal(j.reason, READ_DENY_MESSAGE(abs, statSync(abs).size, getAdapter("gemini").toolNamePrefix));
    assert.ok(j.reason.includes("mcp_context-mode_ctx_execute("), j.reason);
  });

  test("gemini BeforeTool run_shell_command `cat <small file>` still runs", async (t) => {
    const { repo, env } = sandbox(t);
    writeFileSync(path.join(repo, "small.txt"), "tiny\n");
    const out = await handleHook("gemini", { session_id: "g1", transcript_path: "", cwd: repo, hook_event_name: "BeforeTool",
      timestamp: "2026-10-26T00:00:00Z", tool_name: "run_shell_command", tool_input: { command: "cat small.txt" } }, env);
    assert.equal(out.exitCode, 0);
    assert.equal(out.stdout, "");
  });

  // D-HA-GEMINI-HINT-1: the AfterTool handle line is the hint the agent runs next. With the session prompt naming the
  // FATAL line, that exact ctx_search call returns the FATAL line (before, the bare command matched nothing in the
  // source and H9 listed the first chunks by position).
  test("gemini AfterTool handle line: the ctx_search it names returns the FATAL line the prompt asks for", async (t) => {
    const { repo, big, env } = sandbox(t);
    const { ctxSearch } = await import("../src/core/tools/search.ts");
    const { resolveProject } = await import("../src/core/project/resolve.ts");
    const base = { session_id: "g1", transcript_path: "", cwd: repo, timestamp: "2026-10-26T00:00:00Z" };
    await handleHook("gemini", { ...base, hook_event_name: "BeforeAgent", prompt: "read logs/app.log with a shell cat and tell me the value on the FATAL line" }, env);
    const out = await handleHook("gemini", { ...base, hook_event_name: "AfterTool", tool_name: "run_shell_command",
      tool_input: { command: "cat logs/app.log" }, tool_response: { llmContent: big, returnDisplay: big } }, env);
    const reason = JSON.parse(out.stdout).reason;
    const hl = reason.slice(reason.lastIndexOf("\n") + 1);
    assert.ok(hl.startsWith("Cut, ") && hl.includes(" B. Call mcp_context-mode_ctx_search({queries:["), hl);
    const queries = JSON.parse(hl.slice(hl.indexOf("queries:") + 8, hl.indexOf("], source:") + 1));
    const source = JSON.parse(hl.slice(hl.indexOf("source:") + 7, hl.indexOf("})")));
    const project = resolveProject("gemini", { env, argv: [], cwd: repo });
    const ctx = { project, sessionId: "g1", turn: 1, signal: new AbortController().signal };
    // The output is over SYNC_INDEX_MAX_BYTES, so its chunks are written detached: wait for them, then assert.
    let text = "";
    for (const end = Date.now() + 5000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
      text = (await ctxSearch.handler({ queries, source }, ctx)).text;
      if (text.includes("QX-7731-ZETA")) break;
    }
    assert.ok(text.includes("FATAL disk quota code=QX-7731-ZETA"), hl + "\n" + text.slice(0, 400));
  });
});

describe("PRD-v2 section 10: readStdin without the stream stack (D-CI-PERF-6)", { concurrency: CONC }, () => {
  // Unit tests for src/core/hooks/io.ts readStdin (DEVIATIONS D-CI-PERF-6): the bytes on stdin come back unchanged,
  // and the read does not build the process.stdin stream stack (net, stream, pipe_wrap) on a pipe.
  const IO = join(import.meta.dirname, "..", "src", "core", "hooks", "io.ts");
  const PROBE = `const { readStdin } = await import(${JSON.stringify(pathToFileURL(IO).href)});
const before = new Set(process.moduleLoadList);
const s = await readStdin();
const added = process.moduleLoadList.filter((m) => !before.has(m));
process.stderr.write(JSON.stringify({ len: Buffer.byteLength(s), net: added.includes("NativeModule net"), stream: added.includes("NativeModule stream") }));
process.stdout.write(s);`;

  function run(input) {
    return spawnSync(process.execPath, ["--input-type=module", "-e", PROBE], { input, encoding: "utf8", maxBuffer: 1 << 26 });
  }

  for (const [name, input] of [["empty", ""], ["small JSON", JSON.stringify({ hook_event_name: "PreToolUse", tool_input: { command: "ls ü 😀" } })], ["1 MiB", "x".repeat(1 << 20)]]) {
    test(`readStdin returns the stdin bytes unchanged: ${name}`, () => {
      const r = run(input);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout, input);
      assert.equal(JSON.parse(r.stderr).len, Buffer.byteLength(input));
    });
  }

  test("readStdin on a pipe loads no net or stream module (D-CI-PERF-6)", () => {
    const r = run("{}");
    assert.equal(r.status, 0, r.stderr);
    const info = JSON.parse(r.stderr);
    assert.equal(info.net, false, "net loaded: stdin went through the process.stdin stream");
    assert.equal(info.stream, false, "stream loaded: stdin went through the process.stdin stream");
  });
});

describe("PRD-v2 section 10: hint throttle", { concurrency: CONC }, () => {
  // Unit tests for src/core/hooks/throttle.ts (impl/09 §2, A20, A24; DECISIONS-r9 E5; impl/08 §6.1 step 8).
  // shouldHint(db, sessionId, onceKey, everyN?): boolean. Marker lives in meta under
  // "hint:" + sessionId + ":" + onceKey. Keyed by session id only: no ppid, no "latest session" guess.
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

  async function withDb(fn) {
    const root = mkdtempSync(join(tmpdir(), "cm-throttle-"));
    const db = await openDb(fakeProject(root, "a".repeat(16)));
    try {
      await fn(db, root);
    } finally {
      closeDb(db);
      rmSync(root, { recursive: true, force: true });
    }
  }

  test("once key: fires on the first call only, then never again in the same session", async () => {
    await withDb(async (db) => {
      assert.equal(shouldHint(db, "s1", "grep:s1"), true);
      assert.equal(shouldHint(db, "s1", "grep:s1"), false);
      assert.equal(shouldHint(db, "s1", "grep:s1"), false);
      assert.equal(metaGet(db, "hint:s1:grep:s1"), "1");
    });
  });

  test("GP3/hint-once-per-session (throttle slice): same session id, 3 Reads -> one hint, no tmp dirs made", async () => {
    await withDb(async (db, root) => {
      const fired = [1, 2, 3].map(() => shouldHint(db, "sess-read", "read:sess-read"));
      assert.deepEqual(fired, [true, false, false]);
      // The marker is a meta row, not a file or dir: the project dir holds only the DB files.
      assert.deepEqual(
        readdirSync(join(root, "projects", "a".repeat(16))).filter((f) => !f.startsWith("context.db")),
        [],
      );
    });
  });

  test("different session ids get their own marker", async () => {
    await withDb(async (db) => {
      assert.equal(shouldHint(db, "s1", "bash"), true);
      assert.equal(shouldHint(db, "s2", "bash"), true);
      assert.equal(shouldHint(db, "s1", "bash"), false);
      assert.equal(shouldHint(db, "s2", "bash"), false);
    });
  });

  test("different once keys in one session are independent", async () => {
    await withDb(async (db) => {
      assert.equal(shouldHint(db, "s1", "read:s1"), true);
      assert.equal(shouldHint(db, "s1", "grep:s1"), true);
      assert.equal(shouldHint(db, "s1", "read:s1"), false);
    });
  });

  test("E5: same session id from two processes (two ppids) shares one marker -> one hint", async () => {
    const root = mkdtempSync(join(tmpdir(), "cm-throttle-"));
    const project = fakeProject(root, "b".repeat(16));
    const a = await openDb(project);
    const b = await openDb(project);
    try {
      assert.equal(shouldHint(a, "shared", "bash"), true);
      assert.equal(shouldHint(b, "shared", "bash"), false);
    } finally {
      closeDb(a);
      closeDb(b);
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("E5: empty session id -> zero hints and no marker written", async () => {
    await withDb(async (db) => {
      assert.equal(shouldHint(db, "", "bash"), false);
      assert.equal(shouldHint(db, "", "bash"), false);
      assert.equal(shouldHint(db, "", "mcp", 3), false);
      const n = db.raw.prepare("SELECT COUNT(*) AS n FROM meta").get().n;
      assert.equal(n, 0);
    });
  });

  test("everyN: fires on calls 1, 1+N, 1+2N (N=3)", async () => {
    await withDb(async (db) => {
      const fired = [];
      for (let i = 1; i <= 8; i++) fired.push(shouldHint(db, "s1", "mcp:s1", 3));
      assert.deepEqual(fired, [true, false, false, true, false, false, true, false]);
      assert.equal(metaGet(db, "hint:s1:mcp:s1"), "8");
    });
  });

  test("everyN = MCP_HINT_EVERY: fires on the 1st and (1+MCP_HINT_EVERY)th call", async () => {
    await withDb(async (db) => {
      const fired = [];
      for (let i = 1; i <= MCP_HINT_EVERY + 1; i++) fired.push(shouldHint(db, "s1", "mcp:s1", MCP_HINT_EVERY));
      assert.equal(fired[0], true);
      assert.equal(fired.slice(1, MCP_HINT_EVERY).every((f) => f === false), true);
      assert.equal(fired[MCP_HINT_EVERY], true);
    });
  });

  test("everyN = 1 fires on every call", async () => {
    await withDb(async (db) => {
      assert.deepEqual([1, 2, 3].map(() => shouldHint(db, "s1", "mcp", 1)), [true, true, true]);
    });
  });

  test("joins the caller's open write transaction (§2.2 step 4): rollback undoes the marker", async () => {
    await withDb(async (db) => {
      assert.throws(() =>
        withWrite(db, (h) => {
          assert.equal(shouldHint(h, "s1", "bash"), true);
          throw new Error("crash after decide");
        }),
      );
      assert.equal(metaGet(db, "hint:s1:bash"), null);
      // After the rollback the hint is still owed exactly once.
      assert.equal(shouldHint(db, "s1", "bash"), true);
      assert.equal(shouldHint(db, "s1", "bash"), false);
    });
  });

  test("inside a caller transaction the marker commits with the journal row", async () => {
    await withDb(async (db) => {
      withWrite(db, (h) => {
        h.raw.prepare(
          "INSERT INTO events(session_id, worktree, agent, kind, tool, key, path, ok, exit_code, bytes, body, turn," +
            " sandbox_bytes, returned_bytes, created_at, accessed_at) VALUES ('s1','/w','claude-code','cmd','Bash',NULL,NULL,1,0,1,'x',0,0,0,0,0)",
        ).run();
        assert.equal(shouldHint(h, "s1", "bash"), true);
      });
      assert.equal(metaGet(db, "hint:s1:bash"), "1");
      assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM events").get().n, 1);
    });
  });
});

// serial: tests set process.env.HOME and REQUIRE_SECURITY_ENV
describe("PRD-v2 section 10: host tool names in hook output", () => {
  // Hook texts name tools the way the host calls them: row.toolNamePrefix + ctx_*. A bare ctx_search on Gemini
  // (mcp_context-mode_ctx_search) names a tool the model cannot call. Covers the 11 hosts and every hook text
  // that names a tool: Read deny, parse-error deny, policy-unreadable deny, the replace handle line, the
  // compact state block and the pointer line. DEVIATIONS D-HL-NAMES-1.
  function rmTemp(dir) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch (err) {
      if (process.platform !== "win32" || err.code !== "EPERM") throw err;
    }
  }

  // Every ctx_* name in the text carries the prefix (an empty prefix leaves the text as is).
  function allPrefixed(text, prefix) {
    for (const name of TOOL_ORDER) {
      const parts = text.split(name);
      for (let i = 0; i < parts.length - 1; i++) {
        if (!parts[i].endsWith(prefix)) return false;
      }
    }
    return true;
  }

  const ev = (row, cwd, name, canonicalName, input) => ({
    event: "PreToolUse", agent: row.id, sessionId: "s1", cwd, tool: { name, canonicalName, input },
  });

  test("all 11 hosts: the Read deny names <prefix>ctx_execute", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cm-names-"));
    try {
      const big = path.join(dir, "big.log");
      writeFileSync(big, "x".repeat(300 * 1024));
      assert.equal(ADAPTERS.length, 11); // ADR-0026 T18: omp is the 11th row
      for (const row of ADAPTERS) {
        const d = decide(ev(row, dir, "Read", "Read", { file_path: big }), row, []);
        assert.equal(d.kind, "deny", row.id);
        assert.equal(d.reason, READ_DENY_MESSAGE(big, 300 * 1024, row.toolNamePrefix), row.id);
        assert.ok(d.reason.includes(row.toolNamePrefix + "ctx_execute("), row.id + ": " + d.reason);
        assert.ok(allPrefixed(d.reason, row.toolNamePrefix), row.id + ": " + d.reason);
      }
    } finally {
      rmTemp(dir);
    }
  });

  test("all 11 hosts: parse-error and policy-unreadable denies name <prefix>ctx_*", () => {
    const old = process.env[REQUIRE_SECURITY_ENV];
    try {
      for (const row of ADAPTERS) {
        const parse = decide(ev(row, "/", "Bash", "Bash", { command: 'ls; rm -rf / "x' }), row, ["Bash(rm -rf:*)"]);
        assert.deepEqual(parse, { kind: "deny", reason: prefixToolNames(PARSE_ERROR_DENY_LINE, row.toolNamePrefix) }, row.id);
        assert.ok(parse.reason.includes(row.toolNamePrefix + "ctx_execute"), row.id + ": " + parse.reason);
        assert.ok(allPrefixed(parse.reason, row.toolNamePrefix), row.id + ": " + parse.reason);
        process.env[REQUIRE_SECURITY_ENV] = "1";
        const unread = decide(ev(row, "/", "Bash", "Bash", { command: "ls" }), row, null);
        delete process.env[REQUIRE_SECURITY_ENV];
        assert.deepEqual(unread, { kind: "deny", reason: prefixToolNames(POLICY_UNREADABLE_LINE, row.toolNamePrefix) }, row.id);
        assert.ok(unread.reason.includes(row.toolNamePrefix + "ctx_doctor"), row.id + ": " + unread.reason);
      }
    } finally {
      if (old === undefined) delete process.env[REQUIRE_SECURITY_ENV];
      else process.env[REQUIRE_SECURITY_ENV] = old;
    }
  });

  test("REPLACE_HANDLE_LINE and renderState take the host prefix; the intent is never rewritten", () => {
    const p = "mcp_context-mode_";
    const line = REPLACE_HANDLE_LINE("grep ctx_search notes", "s1", 9, p);
    assert.equal(line, "Cut, 9 B. Call " + p + 'ctx_search({queries:["grep ctx_search notes"], source:"s1"}) ([""] for all)');
    assert.equal(REPLACE_HANDLE_LINE("q", "s1", 9), 'Cut, 9 B. Call ctx_search({queries:["q"], source:"s1"}) ([""] for all)');
    const rows = [{
      seq: 1, session_id: "s1", worktree: "/w", agent: "gemini", kind: "prompt", tool: null, key: null, path: null, ok: 1,
      exit_code: null, bytes: 0, body: "fix the login test", turn: 1, sandbox_bytes: 0, returned_bytes: 0, created_at: 0, accessed_at: 0,
    }];
    const block = renderState(rows, 1, undefined, p);
    assert.ok(block.includes("more: " + p + "ctx_search("), block);
    assert.ok(allPrefixed(block, p), block);
  });

  test("gemini AfterTool `cat big.log`: the deny reason names mcp_context-mode_ctx_search", async (t) => {
    const root = mkdtempSync(path.join(tmpdir(), "cm-names-gem-"));
    const oldHome = process.env.HOME;
    process.env.HOME = root; process.env.USERPROFILE = root;
    t.after(() => { process.env.HOME = oldHome; rmTemp(root); });
    const repo = path.join(root, "repo");
    mkdirSync(path.join(repo, ".git"), { recursive: true });
    writeFileSync(path.join(repo, ".git", "HEAD"), "ref: refs/heads/main\n");
    const lines = [];
    for (let i = 0; i < 4000; i++) lines.push("INFO line " + i + " request ok");
    const big = lines.join("\n") + "\n";
    const env = { HOME: root, USERPROFILE: root, PATH: process.env.PATH };
    const base = { session_id: "g-names", transcript_path: "", cwd: repo, timestamp: "2026-10-26T00:00:00Z" };
    const at = await handleHook("gemini", { ...base, hook_event_name: "AfterTool", tool_name: "run_shell_command",
      tool_input: { command: "cat big.log" }, tool_response: { llmContent: big, returnDisplay: big } }, env);
    const j = JSON.parse(at.stdout);
    assert.equal(j.decision, "deny");
    assert.ok(j.reason.includes("mcp_context-mode_ctx_search({queries:"), j.reason.slice(-300));
    assert.ok(allPrefixed(j.reason, "mcp_context-mode_"), j.reason.slice(-300));
  });
});

// serial: sets process.env.HOME in before(); process.env is shared by every test in the file
describe("PRD-v2 section 10: usage rows", () => {
  // D-M5-arch-2: AuxEventName gains "Usage" (OpenCode step-finish -> eventMap.Usage). handleHook
  // appends one kind:"cost" row per event; plugins never touch context.db directly (impl/12 §1),
  // only handleHook does. Dedup lives in the store (cost-dedup.test.mjs), not in handleHook.
  // D-M5-H1-1: handleHook is called with the impl/09 §4 signature handleHook(agent, raw, env) and
  // returns HookOutput { stdout, exitCode }; OpenCode's allow shape is { stdout: "", exitCode: 0 }.
  let root;
  let home;
  let oldHome;
  let env;

  // D-M3-F-9: detached writes keep their handle open (A21); Windows cleanup is best-effort.
  function rmTemp(dir) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch (err) {
      if (process.platform !== "win32" || err.code !== "EPERM") throw err;
    }
  }

  before(() => {
    root = mkdtempSync(path.join(tmpdir(), "cm-usage-"));
    home = path.join(root, "home");
    mkdirSync(home);
    oldHome = process.env.HOME;
    process.env.HOME = home; process.env.USERPROFILE = home; // resolveConfigDir reads the process env (D-M1-T3-5)
    env = { HOME: home, USERPROFILE: home, PATH: process.env.PATH };
  });

  after(() => {
    process.env.HOME = oldHome;
    rmTemp(root);
  });

  function newRepo() {
    const repo = mkdtempSync(path.join(root, "repo-"));
    execFileSync("git", ["init", "-q", repo]);
    return repo;
  }

  function costRows(sessionId) {
    const projects = path.join(home, ".context-mode", "projects");
    if (!existsSync(projects)) return [];
    const rows = [];
    for (const key of readdirSync(projects)) {
      const f = path.join(projects, key, "context.db");
      if (!existsSync(f)) continue;
      const db = new DatabaseSync(f, { readOnly: true });
      try {
        rows.push(...db.prepare("SELECT * FROM events WHERE kind = 'cost' AND session_id = ?").all(sessionId));
      } finally {
        db.close();
      }
    }
    return rows;
  }

  async function waitRows(sessionId, n) {
    const end = Date.now() + 5000;
    for (;;) {
      const rows = costRows(sessionId);
      if (rows.length >= n || Date.now() > end) return rows;
      await new Promise((r) => setTimeout(r, 10));
    }
  }

  function stepFinish(repo, sessionID, turn) {
    return { type: "step-finish", sessionID, directory: repo, turn };
  }

  test("[M5] usage/opencode-step-finish-maps-to-Usage-event", async () => {
    const repo = newRepo();
    const out = await handleHook("opencode", stepFinish(repo, "s-usage-1", 1), env);
    assert.deepEqual(out, { stdout: "", exitCode: 0 });
    const rows = await waitRows("s-usage-1", 1);
    assert.equal(rows.length, 1);
    const r = rows[0];
    assert.equal(r.kind, "cost");
    assert.equal(r.agent, "opencode");
    assert.equal(r.turn, 1);
    assert.equal(r.tool, null); // not a ctx_stats call row (D-M4-S3-1)
  });

  test("[M5] usage/writes-one-cost-row-per-handleHook-call", async () => {
    const repo = newRepo();
    // Three step-finish events in one turn: one row (store dedup); a new turn adds one row.
    for (let i = 0; i < 3; i++) {
      const out = await handleHook("opencode", stepFinish(repo, "s-usage-2", 1), env);
      assert.deepEqual(out, { stdout: "", exitCode: 0 });
    }
    await handleHook("opencode", stepFinish(repo, "s-usage-2", 2), env);
    const rows = await waitRows("s-usage-2", 2);
    await new Promise((r) => setTimeout(r, 100)); // let any late detached duplicate land
    const final = costRows("s-usage-2");
    assert.equal(final.length, 2, JSON.stringify(rows));
    assert.deepEqual(final.map((r) => r.turn).sort(), [1, 2]);
  });

  test("[M5] usage/plugins-never-touch-context.db-directly (impl/12 §1): handleHook is the only writer", async () => {
    const repo = newRepo();
    // The plugin entry passes only the raw call-site object: no db handle, no path. handleHook opens the DB.
    const out = await handleHook("opencode", stepFinish(repo, "s-usage-3", 1), env);
    assert.deepEqual(out, { stdout: "", exitCode: 0 });
    assert.equal((await waitRows("s-usage-3", 1)).length, 1);
  });

  test("[M5] usage/no-project-fails-open-with-no-row", async () => {
    const { label, stderr, ...out } = await handleHook("opencode", { type: "step-finish", sessionID: "s-usage-4", turn: 1 }, env);
    assert.deepEqual(out, { stdout: "", exitCode: 0 });
    // D-1477-INPROC-STDERR-1: in process, the failure line rides on the output for the host channel, not on process.stderr.
    assert.equal(label, "NO_PROJECT");
    assert.ok(stderr.startsWith("hooks: no project: NO_PROJECT"), stderr);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(costRows("s-usage-4").length, 0);
  });

  // D-M5-P2-4, impl/12 §4.6 step 2: the OpenCode `context` call (SessionStart) reads and clears the
  // pending-compact marker inside handleHook; the plugin never opens context.db.
  test("[M5] usage/opencode-context-takes-pending-compact-once", async () => {
    const repo = newRepo();
    const sid = "s-usage-5";
    const ctx = () => handleHook("opencode", { type: "context", sessionID: sid, directory: repo, turn: 1 }, env);
    const pre = await handleHook("opencode", { type: "compaction", sessionID: sid, directory: repo, turn: 1 }, env);
    assert.deepEqual(pre, { stdout: "", exitCode: 0 });
    const first = await ctx();
    assert.equal(first.exitCode, 0);
    assert.notEqual(first.stdout, "");
    const second = await ctx(); // marker taken: no compact state a second time
    assert.notEqual(second.stdout, first.stdout);
  });
});
