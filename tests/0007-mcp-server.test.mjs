// tests/0007-mcp-server.test.mjs
// Area: ADR-0004, ADR-0005, ADR-0007, PRD-v2 sections 6-7: MCP server, tool registry, call shapes.
// One file per ADR area (ADR-0024).
import { describe, test, before, after } from "node:test";
import { CONC } from "./_lib/concurrency.mjs";
import assert from "node:assert/strict";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, realpathSync, readdirSync, existsSync, chmodSync, symlinkSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import vm from "node:vm";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod/v4";
import { TOOLS, checkCall } from "../src/core/tools/registry.ts";
import * as C from "../src/core/contracts/constants.ts";
import { ERROR_TEXT } from "../src/core/contracts/errors.ts";
import { DESCRIPTION_CAP, SURFACE_CAP } from "../src/core/contracts/constants.ts";
import { ctxResume } from "../src/core/tools/resume.ts";
import { ctxStats } from "../src/core/tools/stats.ts";
import { ctxPurge } from "../src/core/tools/purge.ts";
import { ctxDoctor } from "../src/core/tools/doctor.ts";
import { ctxUpgrade } from "../src/core/tools/upgrade.ts";
import { installExitGuard } from "../src/core/lifecycle/exit.ts";
import * as lifecycle from "../src/core/lifecycle/exit.ts";
import { INSTRUCTIONS } from "../src/entries/server.ts";
import { AGENT_IDS } from "../src/core/contracts/agents.ts";
import piExtension from "../src/entries/pi.ts";
import * as opencodePlugin from "../src/entries/opencode.ts";
import { spawnBundle } from "../e2e/harness/mcp-client.mjs";

describe("ADR-0005 tool registry", { concurrency: CONC }, () => {
  // Unit tests for src/core/tools/registry.ts (impl/11 §1). TOOLS: readonly ToolDef<any>[], fixed order of 9.

  test("TOOLS has exactly the 9 tools in TOOL_ORDER order", () => {
    assert.deepEqual(TOOLS.map((t) => t.name), [...C.TOOL_ORDER]);
  });

  test("TOOLS is frozen", () => {
    assert.ok(Object.isFrozen(TOOLS));
  });

  test("readOnly is true only for ctx_search, ctx_resume, ctx_stats", () => {
    const readOnlyNames = TOOLS.filter((t) => t.readOnly).map((t) => t.name).sort();
    assert.deepEqual(readOnlyNames, ["ctx_resume", "ctx_search", "ctx_stats"]);
  });

  test("alwaysLoad is true only for ctx_execute", () => {
    const alwaysLoadNames = TOOLS.filter((t) => t.alwaysLoad).map((t) => t.name);
    assert.deepEqual(alwaysLoadNames, ["ctx_execute"]);
  });

  test("every ToolDef has a name, description, schema and handler", () => {
    for (const t of TOOLS) {
      assert.equal(typeof t.name, "string");
      assert.equal(typeof t.description, "string");
      assert.ok(t.schema);
      assert.equal(typeof t.handler, "function");
    }
  });

  test("no tool named ctx_route is registered (internal-only dispatch target)", () => {
    assert.ok(!TOOLS.some((t) => t.name === "ctx_route"));
  });

  // impl/11 §1 step 1, D-M4-arch-3: from M4 the session tools are the real modules, not the not-built stub.

  for (const [name, mod] of [["ctx_resume", ctxResume], ["ctx_stats", ctxStats], ["ctx_purge", ctxPurge]]) {
    test(name + " uses the real module's handler and schema (M4 stub dropped)", () => {
      const t = TOOLS.find((x) => x.name === name);
      assert.equal(t.handler, mod.handler);
      assert.equal(t.schema, mod.schema);
    });
  }

  // D-M5-arch-6: from M5 ctx_doctor and ctx_upgrade are the real modules; no tool is a stub.

  for (const [name, mod] of [["ctx_doctor", ctxDoctor], ["ctx_upgrade", ctxUpgrade]]) {
    test(name + " uses the real module's handler and schema (M5 stub dropped)", () => {
      const t = TOOLS.find((x) => x.name === name);
      assert.equal(t.handler, mod.handler);
      assert.equal(t.schema, mod.schema);
    });
  }
});

  // serial: t.mock replaces process.kill and setTimeout
describe("ADR-0004 server entry and exit guard", () => {
  // Unit tests for src/entries/server.ts (impl/11 §5) and src/core/lifecycle/exit.ts (impl/11 §4).

  test("INSTRUCTIONS is a non-empty string under INSTRUCTIONS_CAP", () => {
    assert.equal(typeof INSTRUCTIONS, "string");
    assert.ok(INSTRUCTIONS.length > 0);
    assert.ok(INSTRUCTIONS.length <= C.INSTRUCTIONS_CAP);
  });

  test("INSTRUCTIONS carries no case-sensitive lint-banned words (ADR-0005)", () => {
    for (const banned of ["MUST", "NEVER", "ALWAYS", "CRITICAL", "MANDATORY", "IMPORTANT", "REQUIRED", "DO NOT"]) {
      assert.ok(!INSTRUCTIONS.includes(banned), banned);
    }
  });

  test("installExitGuard registers nothing on stdin when isTTY is true", () => {
    const before = process.stdin.listenerCount("end");
    installExitGuard({ onShutdown: () => {}, isTTY: true });
    assert.equal(process.stdin.listenerCount("end"), before);
  });

  test("installExitGuard attaches an 'end' listener when isTTY is false", () => {
    const beforeListeners = process.stdin.listeners("end");
    installExitGuard({ onShutdown: () => {}, isTTY: false });
    const afterListeners = process.stdin.listeners("end");
    assert.equal(afterListeners.length, beforeListeners.length + 1);
    // Remove the listener this test added, so a later 'end' emit does not fire it (D-M2-F1-1).
    process.stdin.removeListener("end", afterListeners.find((l) => !beforeListeners.includes(l)));
  });

  // The real guard sends SIGTERM to process.pid on 'end' (impl/11 §4 step 4), which would kill
  // this test runner. So process.kill and setTimeout are mocked: the test checks onShutdown, the
  // SIGTERM sent at once, and the SIGKILL sent after EXIT_SIGKILL_MS (D-M2-F1-1).
  test("installExitGuard calls onShutdown on stdin 'end', then SIGTERM, then SIGKILL", (t) => {
    const kills = [];
    t.mock.method(process, "kill", (pid, sig) => { kills.push([pid, sig]); return true; });
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let called = false;
    installExitGuard({ onShutdown: () => { called = true; }, isTTY: false });
    process.stdin.emit("end");
    assert.equal(called, true);
    assert.deepEqual(kills, [[process.pid, "SIGTERM"]]);
    t.mock.timers.tick(C.EXIT_SIGKILL_MS - 1);
    assert.deepEqual(kills, [[process.pid, "SIGTERM"]]);
    t.mock.timers.tick(1);
    assert.deepEqual(kills, [[process.pid, "SIGTERM"], [process.pid, "SIGKILL"]]);
  });

  // D-1561-EXIT-DRAIN-1: the drain waits for the replies of the requests read before EOF; a cancelled request needs none,
  // and a reply that never comes holds the exit EXIT_DRAIN_MS at most (under EXIT_SIGTERM_MS: GP9).
  test("requestDrain: idle at once, waits for each read request's reply, drops a cancelled one, gives up after EXIT_DRAIN_MS", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { requestDrain } = lifecycle;
    const calls = [];
    const d = requestDrain();
    d.whenIdle(() => calls.push("idle-0"));
    d.read({ jsonrpc: "2.0", id: 1, method: "initialize" });
    d.read({ jsonrpc: "2.0", method: "notifications/initialized" });
    d.read({ jsonrpc: "2.0", id: 2, method: "tools/call" });
    d.read({ jsonrpc: "2.0", id: 3, method: "tools/call" });
    d.whenIdle(() => calls.push("idle-1"));
    d.sent({ jsonrpc: "2.0", id: 1, result: {} });
    d.sent({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
    d.read({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 3 } });
    assert.deepEqual(calls, ["idle-0"]);
    d.sent({ jsonrpc: "2.0", id: 2, result: {} });
    assert.deepEqual(calls, ["idle-0", "idle-1"]);
    d.read({ jsonrpc: "2.0", id: 4, method: "tools/call" });
    d.whenIdle(() => calls.push("idle-2"));
    t.mock.timers.tick(C.EXIT_DRAIN_MS - 1);
    assert.deepEqual(calls, ["idle-0", "idle-1"]);
    t.mock.timers.tick(1);
    assert.deepEqual(calls, ["idle-0", "idle-1", "idle-2"]);
    d.sent({ jsonrpc: "2.0", id: 4, result: {} });
    assert.equal(calls.length, 3, "done runs once");
    assert.ok(C.EXIT_DRAIN_MS < C.EXIT_SIGTERM_MS);
  });

  // #1639: two requests in flight under one id (a multiplexing client) were one entry, so the first reply made the drain
  // idle and the exit could cut the second reply. #1640: a notification carrying an id (notifications/progress) entered
  // the set and held the exit the whole EXIT_DRAIN_MS, waiting for a reply notifications never get.
  test("[#1639 #1640] D-1639-DRAIN-COUNT-1: the drain counts each request with an id, and a notification is never a request", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { requestDrain } = lifecycle;
    const calls = [];
    const d = requestDrain();
    d.read({ jsonrpc: "2.0", id: 7, method: "tools/call" });
    d.read({ jsonrpc: "2.0", id: 7, method: "tools/call" });
    d.whenIdle(() => calls.push("idle-dup"));
    d.sent({ jsonrpc: "2.0", id: 7, result: {} });
    assert.deepEqual(calls, [], "one of the two id-7 requests still waits for its reply");
    d.sent({ jsonrpc: "2.0", id: 7, result: {} });
    assert.deepEqual(calls, ["idle-dup"]);
    // a cancel settles one request of the id, not both
    d.read({ jsonrpc: "2.0", id: 8, method: "tools/call" });
    d.read({ jsonrpc: "2.0", id: 8, method: "tools/call" });
    d.read({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 8 } });
    d.whenIdle(() => calls.push("idle-cancel"));
    assert.deepEqual(calls, ["idle-dup"]);
    d.sent({ jsonrpc: "2.0", id: 8, result: {} });
    assert.deepEqual(calls, ["idle-dup", "idle-cancel"]);
    // a reply with no request read (or a second reply) never goes below zero
    d.sent({ jsonrpc: "2.0", id: 8, result: {} });
    d.read({ jsonrpc: "2.0", id: 9, method: "tools/call" });
    d.whenIdle(() => calls.push("idle-9"));
    assert.deepEqual(calls, ["idle-dup", "idle-cancel"], "id 9 still waits");
    d.sent({ jsonrpc: "2.0", id: 9, result: {} });
    assert.deepEqual(calls, ["idle-dup", "idle-cancel", "idle-9"]);
    // #1640: a progress notification with an id is idle at once, no EXIT_DRAIN_MS wait
    d.read({ jsonrpc: "2.0", id: 5, method: "notifications/progress", params: { progressToken: 1, progress: 1 } });
    d.whenIdle(() => calls.push("idle-progress"));
    assert.deepEqual(calls, ["idle-dup", "idle-cancel", "idle-9", "idle-progress"]);
  });

  // D-CR2-SID-1: the MCP server uses the session id the hooks journal under, when the host exposes it.
  test("sessionIdOf: _meta first, then the host session env, then mcp:<serverId>", async () => {
    const { sessionIdOf } = await import("../src/entries/server.ts");
    const env = { CLAUDE_CODE_SESSION_ID: "280ff837-09ba-4152-bb02-89ec3a42eca9" };
    assert.equal(sessionIdOf({ sessionId: "m-1" }, "claude-code", env, "srv"), "m-1");
    assert.equal(sessionIdOf(undefined, "claude-code", env, "srv"), "280ff837-09ba-4152-bb02-89ec3a42eca9");
    assert.equal(sessionIdOf(undefined, "claude-code", {}, "srv"), "mcp:srv");
    assert.equal(sessionIdOf(undefined, "claude-code", { CLAUDE_CODE_SESSION_ID: "" }, "srv"), "mcp:srv");
    // A host without a session env keeps the process-local id.
    assert.equal(sessionIdOf(undefined, "gemini", env, "srv"), "mcp:srv");
    assert.equal(sessionIdOf(undefined, undefined, env, "srv"), "mcp:srv");
  });

  // #1411 (D-1411-ZCODE-SID-1): ZCode (zai-org/ZCode fec97590 adapters/src/mcp/index.ts mcpRequestMeta) sends its
  // session id on every tools/call as _meta.session_id and again under "com.zcode/request-context". It refuses a
  // session env in the MCP config, so _meta is its one channel. The hooks journal under that same id.
  test("sessionIdOf: zcode reads its own _meta session_id, the id its hooks journal under", async () => {
    const { sessionIdOf } = await import("../src/entries/server.ts");
    const meta = { trace_id: "t-1", session_id: "sess_zc_1", turn_id: "u-1", "com.zcode/request-context": { trace_id: "t-1", session_id: "sess_zc_1" } };
    assert.equal(sessionIdOf(meta, "zcode", {}, "srv"), "sess_zc_1");
    assert.equal(sessionIdOf({ ...meta, session_id: "" }, "zcode", {}, "srv"), "mcp:srv");
    assert.equal(sessionIdOf(undefined, "zcode", {}, "srv"), "mcp:srv");
  });
});

  // serial: before/after set process.env.HOME
describe("ADR-0007 call shape on every host", () => {
  // Owner report: Pi rejected `ctx_search` called with {} ("queries: must have required properties queries").
  // Contract for every host (DEVIATIONS D-CALL-SHAPE-1):
  //   1. each tool description leads with one exact example call and names the required fields (one source:
  //      src/prompt/tools/<tool>.md); the example is valid input for the tool's own schema;
  //   2. a call that reaches our code with {} or a wrong shape gets ONE isError line that shows the exact call;
  //   3. the schema every MCP host receives keeps `required`, and is the same on all MCP hosts.


  const REPO = join(import.meta.dirname, "..");
  let root;
  let repo;
  let bundleDir;
  let oldHome;

  before(() => {
    root = realpathSync.native(mkdtempSync(join(tmpdir(), "cm-call-shape-"))); // D-WIN-TMP-LONG-1: Windows tmpdir is RUNNER~1, the server prints runneradmin
    repo = join(root, "repo");
    mkdirSync(repo);
    execFileSync("git", ["init", "-q", repo]);
    oldHome = process.env.HOME;
    process.env.HOME = root;
    process.env.USERPROFILE = root;
    bundleDir = join(root, "bundle");
    const r = spawnSync(process.execPath, [join(REPO, "build", "build.mjs"), "--out", bundleDir], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
  });

  after(() => {
    process.env.HOME = oldHome;
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    } catch (err) {
      // Same rule as tests/plugins/pi-ops-ported.test.mjs: Windows keeps the in-process DB file open.
      if (process.platform !== "win32" || err.code !== "EPERM") throw err;
    }
  });

  // The example call is the text between the first pair of backticks in the description.
  function exampleOf(description) {
    const a = description.indexOf("`");
    const b = description.indexOf("`", a + 1);
    return a < 0 || b < 0 ? "" : description.slice(a + 1, b);
  }
  const requiredOf = (tool) => z.toJSONSchema(tool.schema, { target: "draft-2020-12", io: "input" }).required ?? [];
  const oneLine = (text) => !text.includes("\n") && !text.includes("\n    at ") && !text.includes("ZodError");
  // D-CALL-SHAPE-1 + #1438: the line ends with "Correct call: <call>"; that call is the description's example or
  // the caller's own args plus the missing fields, and the tool's own schema accepts it.
  const showsCorrectCall = (text, tool) => {
    const at = text.lastIndexOf("Correct call: ");
    if (at < 0) return false;
    const call = text.slice(at + "Correct call: ".length);
    if (!call.startsWith(tool.name + "(") || !call.endsWith(")")) return false;
    return tool.schema.safeParse(vm.runInNewContext("(" + call.slice(tool.name.length + 1, -1) + ")")).success;
  };

  for (const tool of TOOLS) {
    test(`${tool.name}: description leads with one exact example call that its own schema accepts`, () => {
      assert.ok(tool.description.startsWith("Example: `" + tool.name + "("), tool.description.slice(0, 80));
      const call = exampleOf(tool.description);
      assert.ok(call.startsWith(tool.name + "(") && call.endsWith(")"), call);
      const args = vm.runInNewContext("(" + call.slice(tool.name.length + 1, -1) + ")");
      const parsed = tool.schema.safeParse(args);
      assert.equal(parsed.success, true, JSON.stringify(parsed.error?.issues));
    });

    test(`${tool.name}: description names the required fields`, () => {
      const req = requiredOf(tool);
      const line = tool.description.slice(tool.description.indexOf("Required:"));
      assert.ok(tool.description.includes("Required:"), tool.description.slice(0, 160));
      for (const f of req) assert.ok(line.slice(0, 120).includes(f), `${f} in ${line.slice(0, 120)}`);
      if (req.length === 0) assert.ok(line.startsWith("Required: none") || line.startsWith("Required: one of"), line.slice(0, 60));
      assert.ok(tool.description.length <= DESCRIPTION_CAP);
    });
  }

  test("surface stays under SURFACE_CAP", () => {
    assert.ok(TOOLS.reduce((n, t) => n + t.description.length, 0) <= SURFACE_CAP);
  });

  // Owner 2026-11-03 (D-TIC-PROMPT-1): "her yerde Code Mode felsefesini ... gormek istiyorum". The model reads the
  // ctx_execute description on every turn, so it says the principle in one plain line.
  test("ctx_execute description tells the agent to write code that prints only the answer (Code Mode)", () => {
    const exec = TOOLS.find((t) => t.name === "ctx_execute");
    assert.ok(exec.description.includes("Write code that prints only the answer, not the raw data."), exec.description);
    assert.ok(exec.description.length <= DESCRIPTION_CAP);
  });

  const BAD = [
    ["ctx_search", {}],
    ["ctx_search", { queries: "auth" }],
    ["ctx_search", { query: "auth" }],
    ["ctx_execute", {}],
    ["ctx_execute", { code: "ls" }],
    ["ctx_batch", {}],
    ["ctx_batch", { commands: ["ls"] }],
    ["ctx_resume", { seq: "x" }],
    ["ctx_upgrade", { mode: 5 }],
  ];

  for (const [name, input] of BAD) {
    const tool = TOOLS.find((t) => t.name === name);
    test(`checkCall ${name} ${JSON.stringify(input)}: one isError line that shows the exact call`, () => {
      const out = checkCall(tool, input);
      assert.equal(out.ok, false);
      assert.ok(oneLine(out.line), out.line);
      assert.ok(showsCorrectCall(out.line, tool), out.line);
    });
  }

  async function fakePi() {
    const tools = new Map();
    const handlers = new Map();
    piExtension({ on: (n, fn) => handlers.set(n, fn), registerTool: (t) => tools.set(t.name, t) });
    await handlers.get("before_agent_start")({ systemPrompt: "base" }, { cwd: repo, sessionManager: { getSessionId: () => "pi-1" } });
    return tools;
  }

  for (const [name, input] of BAD) {
    const tool = TOOLS.find((t) => t.name === name);
    test(`Pi ${name} ${JSON.stringify(input)}: the thrown line shows the exact call`, async () => {
      const pi = await fakePi();
      await assert.rejects(
        () => pi.get(name).execute("c1", input),
        (err) => oneLine(err.message) && showsCorrectCall(err.message, tool),
      );
    });

    test(`OpenCode ${name} ${JSON.stringify(input)}: the returned line shows the exact call`, async () => {
      const registered = new Map();
      await opencodePlugin.setupLegacy({ directory: repo, tool: (n, def) => registered.set(n, def) });
      const out = await registered.get(name).execute(input, { sessionID: "oc-1" });
      assert.equal(typeof out, "string");
      assert.ok(oneLine(out), out);
      assert.ok(showsCorrectCall(out, tool), out);
    });
  }

  // #1438: Pi 1.7.0 (pi-agent-core agent-loop.js prepareToolCallArguments -> validateToolArguments) checks the
  // JSON Schema BEFORE execute, so for a missing required field the model got Pi's own refusal, never our line.
  // Pi runs tool.prepareArguments(args) first, inside the same try; a throw becomes the tool-result text.
  // This mirrors that order with ajv on the exact `parameters` Pi receives. Reporter's case: {code} only.
  async function piHostRefusal(piTool, args) {
    const { default: Ajv2020 } = await import("ajv/dist/2020.js");
    try {
      const prepared = typeof piTool.prepareArguments === "function" ? piTool.prepareArguments(args) : args;
      const check = new Ajv2020({ strict: false, allErrors: true }).compile(piTool.parameters);
      if (check(prepared)) return "VALID";
      return `Validation failed for tool "${piTool.name}":\n` + check.errors.map((e) => `  - ${e.instancePath} ${e.message}`).join("\n");
    } catch (err) {
      return err.message;
    }
  }

  test("#1438 Pi ctx_execute {code} only: the host refusal is our one line with a corrected call that keeps the caller's code", async () => {
    const pi = await fakePi();
    const tool = pi.get("ctx_execute");
    assert.ok(tool.parameters.required.includes("language"), "language stays required (ADR-0021 surface unchanged)");
    const text = await piHostRefusal(tool, { code: "echo repro-1438" });
    assert.ok(oneLine(text), text);
    assert.ok(text.startsWith("ctx_execute: "), text);
    assert.match(text, /Correct call: ctx_execute\(\{language:"[a-z]+",code:"echo repro-1438"\}\)$/);
  });

  // #1649 D-1649-PI-SCHEMA-DIALECT-1 (gandalf2014, gsd-pi 3.0.0): a Pi fork whose pi-ai checks tool arguments with
  // `new Ajv({ allErrors: true, strict: false, coerceTypes: true }).compile(tool.parameters)` (packages/pi-ai/dist/utils/
  // validation.js, the draft-07 Ajv default) threw `no schema with key or ref "https://json-schema.org/draft/2020-12/schema"`
  // on the first call of each session; Ajv then holds the schema, so the retry passed. The parameters use only keywords
  // that read the same in draft-07 and 2020-12, so they name no dialect: each validator reads them in its own.
  test("[#1649] D-1649-PI-SCHEMA-DIALECT-1: Pi tool parameters name no JSON Schema dialect, so a draft-07 Ajv takes the first call", async () => {
    const { default: Ajv } = await import("ajv");
    const { default: Ajv2020 } = await import("ajv/dist/2020.js");
    const pi = await fakePi();
    assert.ok(pi.size >= 9, String(pi.size));
    for (const [name, tool] of pi) {
      assert.equal(tool.parameters.$schema, undefined, name);
      assert.doesNotThrow(() => new Ajv({ allErrors: true, strict: false, coerceTypes: true }).compile(tool.parameters), name);
      assert.doesNotThrow(() => new Ajv2020({ allErrors: true, strict: false }).compile(tool.parameters), name);
    }
    const first = new Ajv({ allErrors: true, strict: false, coerceTypes: true }).compile(pi.get("ctx_execute").parameters);
    assert.equal(first({ language: "shell", code: "echo hi" }), true, "the first ctx_execute call of a session is valid");
    assert.equal(first({ code: "echo hi" }), false, "a call with no language is still refused");
  });

  // #1472 (Pi on win32, Bun host): the language schema is anyOf[enum, string] (A9), so Pi's own check passes any
  // string and the value reaches execute. An unknown value that is no program on PATH gets one line that names it
  // and the five supported ids, never the NO_RUNTIME text of a missing supported runtime.
  for (const language of ["hook*error*", "D:\nodejs\node.exe"]) {
    test(`#1472 Pi ctx_execute language ${JSON.stringify(language)}: Pi passes it and the thrown line names the value and the supported ids`, async () => {
      const pi = await fakePi();
      const tool = pi.get("ctx_execute");
      assert.equal(await piHostRefusal(tool, { language, code: "echo 1" }), "VALID", "A9: the schema takes any string");
      await assert.rejects(
        () => tool.execute("c1", { language, code: "echo 1" }),
        (err) => {
          assert.ok(oneLine(err.message), JSON.stringify(err.message));
          assert.ok(err.message.includes(JSON.stringify(language)), err.message);
          for (const id of ["shell", "powershell", "javascript", "typescript", "python"]) assert.ok(err.message.includes(id), id + ": " + err.message);
          assert.ok(!err.message.includes("runtime on PATH. Fix: install it"), err.message);
          return true;
        },
      );
    });
  }

  test("#1438 checkCall ctx_execute {code} only: the corrected call is a copy of the caller's args plus language", () => {
    const out = checkCall(TOOLS.find((t) => t.name === "ctx_execute"), { code: "echo repro-1438" });
    assert.equal(out.ok, false);
    assert.ok(oneLine(out.line), out.line);
    assert.ok(out.line.includes('Correct call: ctx_execute({language:"shell",code:"echo repro-1438"})'), out.line);
  });

  // #1354, #1353: Pi with a JSON-schema model fills every optional field with its zero value.
  // The inputs are the reporter's payload from #1354 (source:"", offset:0, after:0).
  test("Pi whole-schema zero payloads: ctx_search offset:0/after:0/source:\"\" and ctx_resume session:\"\" answer", async () => {
    const pi = await fakePi();
    await pi.get("ctx_index").execute("c0", { content: "README overview: how the project starts", source: "readme-notes" });
    for (const input of [
      { queries: ["README overview"], source: "", scope: "session", sort: "timeline", offset: 0, after: 0 },
      { queries: ["README overview"], source: "", scope: "session", offset: 0, after: 0 },
    ]) {
      const out = await pi.get("ctx_search").execute("c1", input);
      assert.ok(out.content[0].text.includes("README overview"), JSON.stringify(input) + " -> " + out.content[0].text);
    }
    const out = await pi.get("ctx_resume").execute("c2", { session: "" });
    assert.ok(out.content[0].text.startsWith("<context_mode_state"), out.content[0].text);
  });

  test("Pi and OpenCode register the description and the schema the MCP hosts get", async () => {
    const pi = await fakePi();
    const registered = new Map();
    await opencodePlugin.setupLegacy({ directory: repo, tool: (n, def) => registered.set(n, def) });
    for (const tool of TOOLS) {
      assert.equal(pi.get(tool.name).description, tool.description);
      assert.equal(registered.get(tool.name).description, tool.description);
      const want = z.toJSONSchema(tool.schema, { target: "draft-2020-12", io: "input" }).required ?? [];
      const got = pi.get(tool.name).parameters.required ?? [];
      assert.deepEqual(got, want, tool.name);
    }
  });

  // D-C166-NATIVE-CWD-1 (tester report, Codex 0.166.0-alpha.5.1, Windows): the native plugin route starts the MCP
  // server with cwd = the plugin cache dir (mcp.json "cwd": "."), roots [] and no workspace env. Codex sends the
  // workspace only as _meta["codex/sandbox-state-meta"].sandboxCwd (file URL), and only to a server that declares
  // that experimental capability at initialize (probed on 0.166.0-alpha.5.1, macOS). Project = that workspace.
  const SANDBOX_META = "codex/sandbox-state-meta";
  const codexClient = (cwd) => spawnBundle(join(bundleDir, "server.mjs"), { HOME: root, USERPROFILE: root }, ["--agent", "codex"], { cwd });
  const hello = (client) => client.request("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "codex-mcp-client", version: "0" } });

  test("server declares the codex/sandbox-state-meta capability, so Codex sends the workspace", async (t) => {
    const client = codexClient(repo);
    t.after(() => client.kill());
    const init = await hello(client);
    assert.ok(init.capabilities.experimental?.[SANDBOX_META] !== undefined, JSON.stringify(init.capabilities));
    await client.close();
  });

  // #1642: serverInfo said version "dev" in every install. The bundle's own package.json holds the installed version
  // (ctx_doctor D1 reads it), so initialize names it.
  test("[#1642] D-1642-SERVER-VERSION-1: initialize names the bundle's package.json version in serverInfo", async (t) => {
    const client = codexClient(repo);
    t.after(() => client.kill());
    const init = await hello(client);
    const { readFileSync: readText } = await import("node:fs");
    const want = JSON.parse(readText(join(bundleDir, "package.json"), "utf8")).version;
    assert.equal(init.serverInfo?.version, want, JSON.stringify(init.serverInfo));
    assert.notEqual(want, "dev");
    await client.close();
  });

  // #1641: resolveAgent re-runs per tool call (A3), and printed "context-mode: unknown --agent <x>" on each one, so a
  // long session with a mistyped value filled stderr with one line per call. The line goes out once per value.
  test("[#1641] D-1641-AGENT-ONCE-1: an unknown --agent is reported once, however many tool calls follow", { timeout: 60000 }, async () => {
    const { spawn } = await import("node:child_process");
    const child = spawn(process.execPath, [join(bundleDir, "server.mjs"), "--agent", "bogus"], { cwd: repo, env: { ...process.env, HOME: root, USERPROFILE: root, CLAUDE_PROJECT_DIR: repo }, stdio: ["pipe", "pipe", "pipe"] });
    let err = "";
    let out = "";
    child.stderr.on("data", (d) => { err += d; });
    child.stdout.on("data", (d) => { out += d; });
    const frames = [{ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      ...[2, 3, 4].map((id) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "ctx_stats", arguments: {} } }))];
    for (const f of frames) child.stdin.write(JSON.stringify(f) + "\n");
    for (const end = Date.now() + 30000; out.split("\n").filter((l) => l.includes('"id":4')).length === 0 && Date.now() < end; ) await new Promise((r) => setTimeout(r, 50));
    child.stdin.end();
    await new Promise((r) => child.once("exit", r));
    assert.ok(out.includes('"id":4'), "the calls were answered: " + out.slice(0, 400));
    const lines = err.split("\n").filter((l) => l.includes("unknown --agent bogus"));
    assert.equal(lines.length, 1, err);
  });

  test("codex native plugin: started in the plugin dir, a relative path resolves in the _meta workspace (ctx_index application.log)", async (t) => {
    writeFileSync(join(repo, "application.log"), "2026-10-31 ERROR payment gateway timeout\n");
    const client = codexClient(bundleDir);
    t.after(() => client.kill());
    await hello(client);
    const r = await client.request("tools/call", { name: "ctx_index", arguments: { path: "application.log" }, _meta: { [SANDBOX_META]: { sandboxCwd: pathToFileURL(repo).href } } });
    assert.notEqual(r.isError, true, r.content[0].text);
    assert.ok(r.content[0].text.includes("application.log"), r.content[0].text);
    await client.close();
  });

  test("codex native plugin: an absolute path in the workspace is inside the project, not 'outside the project'", async (t) => {
    const client = codexClient(bundleDir);
    t.after(() => client.kill());
    await hello(client);
    const r = await client.request("tools/call", { name: "ctx_index", arguments: { path: join(repo, "application.log") }, _meta: { [SANDBOX_META]: { sandboxCwd: pathToFileURL(repo).href } } });
    assert.notEqual(r.isError, true, r.content[0].text);
    await client.close();
  });

  // D-VSCODE-ROOTS-1 (host-audit vscode-1): VS Code cannot expand ${workspaceFolder} in the USER mcp.json (no folder in
  // that scope: variableResolver.ts throws, the server never starts) and spawns the server in HOME. It declares the roots
  // capability and answers roots/list with the open workspace folders (mcpServer.ts "Reflect workspaces into the MCP
  // roots"). The vscode server takes its project from that answer.
  const vscodeClient = (cwd, roots) => spawnBundle(join(bundleDir, "server.mjs"), { HOME: root, USERPROFILE: root }, ["--agent", "vscode"],
    { cwd, onRequest: (method) => (method === "roots/list" ? { roots } : undefined) });
  const vscodeHello = (client, caps) => client.request("initialize", { protocolVersion: "2025-06-18", capabilities: caps, clientInfo: { name: "Visual Studio Code", version: "1.145.0" } });

  test("vscode: started in HOME with no --workspace-folder, a relative path resolves in the roots/list workspace", async (t) => {
    writeFileSync(join(repo, "vscode-app.log"), "2026-11-05 ERROR checkout timeout\n");
    const client = vscodeClient(root, [{ uri: pathToFileURL(repo).href, name: "repo" }]);
    t.after(() => client.kill());
    await vscodeHello(client, { roots: { listChanged: true } });
    client.notify("notifications/initialized");
    const r = await client.request("tools/call", { name: "ctx_index", arguments: { path: "vscode-app.log" } });
    assert.notEqual(r.isError, true, r.content[0].text);
    assert.ok(r.content[0].text.includes("vscode-app.log"), r.content[0].text);
    await client.close();
  });

  test("vscode: a host with no roots and no workspace folder gets the one-line project fix", async (t) => {
    const client = vscodeClient(root, []);
    t.after(() => client.kill());
    await vscodeHello(client, {});
    client.notify("notifications/initialized");
    const r = await client.request("tools/call", { name: "ctx_index", arguments: { path: "vscode-app.log" } });
    assert.equal(r.isError, true);
    assert.ok(oneLine(r.content[0].text), r.content[0].text);
    assert.ok(r.content[0].text.startsWith("Project source "), r.content[0].text);
    await client.close();
  });

  test("a server started in its own plugin dir with no host workspace never uses that dir: one line names the fix", async (t) => {
    const client = codexClient(bundleDir);
    t.after(() => client.kill());
    await hello(client);
    const r = await client.request("tools/call", { name: "ctx_index", arguments: { path: "application.log" } });
    assert.equal(r.isError, true);
    const text = r.content[0].text;
    assert.ok(oneLine(text), text);
    assert.ok(text.startsWith("Project source "), text);
    assert.ok(text.includes(". Fix: "), text);
    assert.ok(!text.includes(bundleDir), "must not name the plugin dir as the project: " + text);
    await client.close();
  });

  // #1398: a folder the user added to the session (Claude Code /add-dir, --add-dir, permissions.additionalDirectories;
  // Codex --add-dir, sandbox writable_roots) is inside the boundary the host enforces (#852 "restore the boundary the
  // host believes it is enforcing"), so ctx_index and ctx_execute(file=) accept it by default, with no setting. Every
  // folder the host did not grant stays OUTSIDE_ROOT, and that error names the rule and how to add a folder.
  // Wire probed on the hosts: Claude Code 2.1.331 negotiates 2026-07-28 and answers roots/list only as an MRTR input
  // request (it then retries the same tools/call with inputResponses); Codex 0.169.0-alpha.11.1 sends the granted
  // folders in _meta codex/sandbox-state-meta permissionProfile.file_system.entries ({type:path} with access write).
  const CC_ENVELOPE = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": { name: "claude-code", title: "Claude Code", version: "2.1.331" },
    "io.modelcontextprotocol/clientCapabilities": { roots: { listChanged: true }, elicitation: { form: {}, url: {} } },
  };
  const ccClient = async (t, env = {}) => {
    const client = spawnBundle(join(bundleDir, "server.mjs"), { HOME: root, USERPROFILE: root, CLAUDE_PROJECT_DIR: repo, PATH: process.env.PATH ?? "", ...env }, ["--agent", "claude-code"], { cwd: repo });
    t.after(() => client.kill());
    await client.request("server/discover", { _meta: CC_ENVELOPE });
    return client;
  };
  // Claude Code's MRTR loop: answer each roots/list input request with the session's roots, retry the same call.
  async function ccCall(client, name, args, roots) {
    let params = { name, arguments: args, _meta: CC_ENVELOPE };
    for (let round = 1; ; round++) {
      const r = await client.request("tools/call", params);
      if (r.resultType !== "input_required") return { r, round };
      assert.ok(round < 3, "more than two input rounds: " + JSON.stringify(r));
      const inputResponses = {};
      for (const [key, ask] of Object.entries(r.inputRequests ?? {})) {
        assert.equal(ask.method, "roots/list", JSON.stringify(ask));
        inputResponses[key] = { roots: roots.map((p) => ({ uri: pathToFileURL(p).href })) };
      }
      params = { name, arguments: args, _meta: CC_ENVELOPE, inputResponses, ...(r.requestState === undefined ? {} : { requestState: r.requestState }) };
    }
  }
  // A folder outside the containment root (root = parent of the repo dir), as /add-dir ../../manuals would be.
  const outsideDir = (t, file, text) => {
    const d = realpathSync.native(mkdtempSync(join(tmpdir(), "cm-1398-")));
    t.after(() => rmSync(d, { recursive: true, force: true }));
    writeFileSync(join(d, file), text);
    return d;
  };
  const codexGrant = (...writeDirs) => ({
    [SANDBOX_META]: {
      sandboxCwd: pathToFileURL(repo).href,
      permissionProfile: { type: "managed", file_system: { type: "restricted", entries: [
        { path: { type: "special", value: { kind: "root" } }, access: "read" },
        { path: { type: "path", path: repo }, access: "write" },
        ...writeDirs.map((p) => ({ path: { type: "path", path: p }, access: "write" })),
        { path: { type: "special", value: { kind: "slash_tmp" } }, access: "write" },
        { path: { type: "special", value: { kind: "tmpdir" } }, access: "write" },
      ] } },
    },
  });

  test("#1398 claude-code: ctx_index indexes a folder the session added (/add-dir), once Claude Code lists it as a root", async (t) => {
    const added = outsideDir(t, "guide.md", "# Guide\n\nr1398 added folder\n");
    const client = await ccClient(t);
    const { r } = await ccCall(client, "ctx_index", { path: join(added, "guide.md") }, [repo, added]);
    assert.notEqual(r.isError, true, r.content[0].text);
    assert.ok(r.content[0].text.startsWith("Indexed "), r.content[0].text);
    await client.close();
  });

  test("#1398 claude-code: ctx_execute(file=) reads a file in a folder the session added", async (t) => {
    const added = outsideDir(t, "notes.txt", "r1398-marker\n");
    const client = await ccClient(t);
    const code = "console.log(require('fs').readFileSync(process.env.CTX_FILE, 'utf8').trim())";
    const { r } = await ccCall(client, "ctx_execute", { language: "javascript", code, file: join(added, "notes.txt") }, [repo, added]);
    assert.notEqual(r.isError, true, r.content[0].text);
    assert.ok(r.content[0].text.includes("r1398-marker"), r.content[0].text);
    await client.close();
  });

  test("#1398 claude-code: a folder the host did not list stays outside, and the error names the rule and how to add a folder", async (t) => {
    const added = outsideDir(t, "guide.md", "# Guide\n");
    const other = outsideDir(t, "secret.md", "# not granted\n");
    const client = await ccClient(t);
    const { r } = await ccCall(client, "ctx_index", { path: join(other, "secret.md") }, [repo, added]);
    assert.equal(r.isError, true, r.content[0].text);
    const text = r.content[0].text;
    assert.ok(oneLine(text), text);
    assert.ok(text.includes(other), text);
    assert.ok(text.includes("add-dir"), "the error must say how to add a folder to the session: " + text);
    await client.close();
  });

  // #1440 (ADR-0009 §0, ADR-0016 Q23, D-1437-STATS-ROW-1): a Claude Code subagent's own ctx_* call. The server writes the
  // row; its tools/call _meta carries only "claudecode/toolUseId" (Claude Code 2.1.274, no agent marker). The PostToolUse
  // hook for that same call carries agent_id + agent_type (2.1.274 hook input) and the same tool_use_id. ctx_stats By
  // agent shows the subagent type under its host, and each call counts once.
  test("#1440 claude-code: a subagent's ctx_execute shows as its own row under the host in ctx_stats By agent, each call once", async (t) => {
    const sid = "sess-cc-e2e-1440";
    const client = await ccClient(t, { CLAUDE_CODE_SESSION_ID: sid });
    const ccTool = "mcp__plugin_context-mode_context-mode__ctx_execute";
    const run = async (toolUseId, agent) => {
      const args = { language: "javascript", code: "console.log('r1440 ' + 'x'.repeat(200))" };
      const r = await client.request("tools/call", { name: "ctx_execute", arguments: args, _meta: { ...CC_ENVELOPE, "claudecode/toolUseId": toolUseId } });
      assert.notEqual(r.isError, true, r.content[0].text);
      const payload = { session_id: sid, transcript_path: join(root, "t.jsonl"), cwd: repo, permission_mode: "default", hook_event_name: "PostToolUse",
        ...agent, tool_name: ccTool, tool_input: args, tool_response: r.content, tool_use_id: toolUseId };
      const hook = spawnSync(process.execPath, [join(bundleDir, "hook.mjs"), "--agent", "claude-code"], {
        cwd: repo, env: { HOME: root, USERPROFILE: root, CLAUDE_PROJECT_DIR: repo, CLAUDE_CODE_SESSION_ID: sid, PATH: process.env.PATH ?? "" }, encoding: "utf8", input: JSON.stringify(payload),
      });
      assert.equal(hook.status, 0, hook.stderr);
    };
    await run("toolu_main1440", {});
    await run("toolu_sub1440", { agent_id: "a1b2c3", agent_type: "general-purpose" });
    let text = "";
    for (const end = Date.now() + 5000; ;) {
      text = (await client.request("tools/call", { name: "ctx_stats", arguments: {}, _meta: CC_ENVELOPE })).content[0].text;
      if (text.includes("| agent claude-code/general-purpose |") || Date.now() > end) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(text.split("\n").some((l) => l.startsWith("| agent claude-code/general-purpose |")), "no subagent row in the table: " + text);
    assert.ok(text.slice(text.indexOf("By agent (this project)")).includes("\n    general-purpose "), "report row under the host: " + text);
    assert.ok(text.includes("This session · 2 calls"), "each call counts once: " + text);
    await client.close();
  });

  // #1531 (@BBQ4ever, Claude Code 2.1.347): on `claude --continue` (and `--resume` when the picker switches), Claude Code
  // spawns the MCP server with CLAUDE_CODE_SESSION_ID set to a new, empty session id, then switches to the resumed one.
  // Every hook of that process (SessionStart source "resume", UserPromptSubmit, PostToolUse) carries the resumed id in its
  // payload and env, and CLAUDE_PID = the claude process, which is the MCP server's parent (live probe, 2.1.347). The
  // tools/call _meta holds only claudecode/toolUseId and progressToken. ctx_resume({}) and ctx_search scope "session" read
  // the session the hooks journal under; another Claude Code process in the same project keeps its own session.
  test("#1531 claude-code: after --continue the server reads the session the hooks journal under, not the new empty one", async (t) => {
    const home = join(root, "h1531");
    const dir = join(home, "repo");
    mkdirSync(dir, { recursive: true });
    execFileSync("git", ["init", "-q", dir]);
    const resumed = "eaf33cc9-6a19-4488-9f30-1271d0326a15";
    const fresh = "fc288c84-40c2-458e-ae5d-0e537dd6daac";
    const other = "6b1d0f3e-2c4a-4e9b-9a51-0d7c3e2f1a77";
    const transcript = (sid) => join(home, ".claude", "projects", "-repo", sid + ".jsonl");
    const hook = (claudePid, payload) => {
      const r = spawnSync(process.execPath, [join(bundleDir, "hook.mjs"), "--agent", "claude-code"], {
        cwd: dir, encoding: "utf8", input: JSON.stringify({ transcript_path: transcript(payload.session_id), cwd: dir, ...payload }),
        env: { HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: dir, PATH: process.env.PATH ?? "", CLAUDECODE: "1",
          CLAUDE_PID: String(claudePid), CLAUDE_CODE_SESSION_ID: payload.session_id, CLAUDE_CODE_ENTRYPOINT: "cli" },
      });
      assert.equal(r.status, 0, r.stderr);
    };
    // run 1: a first claude process (another pid) starts the session and journals one prompt
    const firstPid = process.pid + 1;
    hook(firstPid, { session_id: resumed, hook_event_name: "SessionStart", source: "startup" });
    hook(firstPid, { session_id: resumed, prompt_id: "p-1", permission_mode: "default", hook_event_name: "UserPromptSubmit", prompt: "rewrite the yakshaver parser" });
    // run 2, `claude --continue`: this process is the claude process; its server env holds the new empty id
    const client = spawnBundle(join(bundleDir, "server.mjs"), {
      HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: dir, PATH: process.env.PATH ?? "", CLAUDECODE: "1",
      CLAUDE_CODE_SESSION_ID: fresh, CLAUDE_CODE_LAUNCHED_BY_SESSION_IDS: fresh, CLAUDE_CODE_ENTRYPOINT: "cli",
    }, ["--agent", "claude-code"], { cwd: dir });
    t.after(() => client.kill());
    await client.request("server/discover", { _meta: CC_ENVELOPE });
    hook(process.pid, { session_id: resumed, hook_event_name: "SessionStart", source: "resume", seconds_since_last_response: 1, context_tokens: 15, prompt_cache_likely_expired: false, estimated_cache_write_usd: 0.0001 });
    hook(process.pid, { session_id: resumed, prompt_id: "p-2", permission_mode: "default", hook_event_name: "UserPromptSubmit", prompt: "now add the wombat fixtures" });
    const big = Array.from({ length: 300 }, (_, i) => `commit ${i.toString(16).padStart(40, "0")} r1531 line ${i}`).join("\n");
    hook(process.pid, { session_id: resumed, permission_mode: "default", hook_event_name: "PostToolUse", tool_name: "Bash",
      tool_input: { command: "git log" }, tool_use_id: "toolu_3", tool_response: { stdout: big, stderr: "", interrupted: false, isImage: false } });
    // a second Claude Code process in the same project starts its own session
    hook(process.ppid, { session_id: other, hook_event_name: "SessionStart", source: "startup" });
    hook(process.ppid, { session_id: other, prompt_id: "p-3", permission_mode: "default", hook_event_name: "UserPromptSubmit", prompt: "bump the kestrel dependency" });
    let n = 4;
    const call = (name, args) => client.request("tools/call", { name, arguments: args, _meta: { "claudecode/toolUseId": "toolu_" + n++, progressToken: n } });
    let text = "";
    for (const end = Date.now() + 5000; ;) {
      text = (await call("ctx_resume", {})).content[0].text;
      if (text.includes("wombat fixtures") || Date.now() > end) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.notEqual(text, C.RESUME_EMPTY_LINE, "ctx_resume({}) read the new empty session");
    assert.ok(text.includes('session="' + resumed + '"'), text);
    assert.ok(text.includes("now add the wombat fixtures") && text.includes("rewrite the yakshaver parser"), text);
    assert.ok(!text.includes("kestrel"), "another process's session: " + text);
    const hit = await call("ctx_search", { queries: ["r1531 line 255"], scope: "session" });
    assert.notEqual(hit.isError, true, hit.content[0].text);
    assert.ok(hit.content[0].text.includes("r1531 line 255"), hit.content[0].text);
    await client.close();
  });

  // #1457 follow-up 2, reported by @Lcstyle: the hooks leave a store from <= 2.2.13 at version 9 (D-1457-HOOK-DEFER-3),
  // and the server ran the v10 step (CREATE INDEX idx_events_session_seq_state, about 30 s once on a 113k-row store) in
  // the journal open of its first ctx_* call, on its main thread: that reply and every other request waited, and the
  // read-only tools answered SCHEMA_STALE on that first call. The reply goes first; the server builds the index after it.
  const STATE_IDX_1457 = "idx_events_session_seq_state";
  // A version-9 store as 2.2.13 left it, in its own HOME: every table, no state read index, `rows` events of three
  // sessions, one body in seven 9,000 B (an overflow page chain, as on a real store).
  function seed1457(name, rows) {
    const home = join(root, "h1457-" + name);
    const dir = join(home, "repo");
    mkdirSync(dir, { recursive: true });
    execFileSync("git", ["init", "-q", dir]);
    const env = { HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: dir, PATH: process.env.PATH ?? "" };
    const boot = { session_id: "boot", transcript_path: join(home, "t.jsonl"), cwd: dir, permission_mode: "default", hook_event_name: "SessionStart", source: "startup" };
    const hook = spawnSync(process.execPath, [join(bundleDir, "hook.mjs"), "--agent", "claude-code"], { cwd: dir, env, encoding: "utf8", input: JSON.stringify(boot) });
    assert.equal(hook.status, 0, hook.stderr);
    const base = join(home, ".context-mode", "projects");
    const dbPath = join(base, readdirSync(base)[0], "context.db");
    const db = new DatabaseSync(dbPath);
    try {
      db.exec("ALTER TABLE sources DROP COLUMN chunk_lo; ALTER TABLE sources DROP COLUMN chunk_hi; DROP INDEX " + STATE_IDX_1457 + "; PRAGMA user_version = 9; BEGIN");
      const ins = db.prepare("INSERT INTO events(session_id, worktree, agent, kind, tool, key, path, ok, body, turn, created_at, accessed_at) VALUES (?, ?, 'claude-code', ?, ?, NULL, NULL, ?, ?, ?, 1, 1)");
      for (let i = 0; i < rows; i++) {
        const prompt = i % 4 === 0;
        ins.run("s-1457-" + (i % 3), dir, prompt ? "prompt" : "cmd", prompt ? null : "Bash", i % 5 === 0 ? 0 : 1, i % 7 === 0 ? "x".repeat(9000) : "line " + i, 1 + Math.floor(i / 12));
      }
      db.exec("COMMIT");
    } finally {
      db.close();
    }
    return { env, dir, dbPath };
  }
  const store1457 = (db) => ({
    version: db.prepare("PRAGMA user_version").get().user_version,
    index: db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = ?").get(STATE_IDX_1457) !== undefined,
    rows: db.prepare("SELECT seq, session_id, kind, tool, ok, body FROM events ORDER BY seq").all(),
  });
  const read1457 = (dbPath) => {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      return store1457(db);
    } finally {
      db.close();
    }
  };
  const server1457 = async (t, s) => {
    const client = spawnBundle(join(bundleDir, "server.mjs"), s.env, ["--agent", "claude-code"], { cwd: s.dir });
    t.after(() => client.kill());
    await client.request("server/discover", { _meta: CC_ENVELOPE });
    return client;
  };

  test("#1457 claude-code: the first ctx_search, ctx_stats and ctx_resume on a version-9 store answer from the store, not with a schema error", { timeout: 60000 }, async (t) => {
    for (const [name, args] of [["ctx_search", { queries: ["line"] }], ["ctx_stats", {}], ["ctx_resume", { session: "s-1457-0" }]]) {
      const s = seed1457(name, 240);
      const client = await server1457(t, s);
      const r = await client.request("tools/call", { name, arguments: args, _meta: CC_ENVELOPE });
      const text = r.content[0].text;
      assert.notEqual(r.isError, true, name + " first call: " + text);
      assert.ok(!text.includes("schema is version"), name + " first call: " + text);
      await client.close();
    }
  });

  test("#1457 claude-code: the first ctx_execute on a version-9 store replies before the index build; the server builds it after the reply, waits out a writer that holds the lock, keeps answering, and keeps every row", { timeout: 60000 }, async (t) => {
    const s = seed1457("execute", 7000);
    const before = read1457(s.dbPath);
    assert.equal(before.version, 9);
    assert.equal(before.index, false);
    const client = await server1457(t, s);
    // A hook that writes right after the reply: it takes the write lock first and holds it past the busy timeout.
    const writer = new DatabaseSync(s.dbPath, { timeout: C.DB_TIMEOUT_MS });
    t.after(() => { if (writer.isOpen) writer.close(); });
    const r = await client.request("tools/call", { name: "ctx_execute", arguments: { language: "javascript", code: "console.log('r1457 first call')" }, _meta: CC_ENVELOPE });
    writer.exec("BEGIN IMMEDIATE");
    const held = performance.now();
    assert.notEqual(r.isError, true, r.content[0].text);
    assert.ok(r.content[0].text.includes("r1457 first call"), r.content[0].text);
    const at = store1457(writer);
    assert.equal(at.version, 9, "the reply came back before the v10 step: no index build inside the call");
    assert.equal(at.index, false);
    assert.deepEqual(at.rows.slice(0, before.rows.length), before.rows, "every row stays the same");
    assert.deepEqual(at.rows.slice(before.rows.length).map((row) => [row.tool, row.ok]), [["ctx_execute", 1]], "the call's journal row");
    writer.prepare("INSERT INTO events(session_id, worktree, agent, kind, tool, ok, body, turn, created_at, accessed_at) VALUES ('s-1457-0', ?, 'claude-code', 'prompt', NULL, 1, 'r1457 hook row', 99, 1, 1)").run(s.dir);
    const asked = performance.now();
    const list = await client.request("tools/list", { _meta: CC_ENVELOPE });
    const waited = performance.now() - asked;
    assert.ok(list.tools.some((tool) => tool.name === "ctx_execute"), JSON.stringify(list));
    assert.ok(waited < 1000, "tools/list answers while the build waits for the lock, not after it: " + Math.round(waited) + " ms");
    await new Promise((res) => setTimeout(res, Math.max(0, C.DB_TIMEOUT_MS + 500 - (performance.now() - held))));
    writer.exec("COMMIT");
    writer.close();
    let done = read1457(s.dbPath);
    for (const end = Date.now() + 4 * C.DB_TIMEOUT_MS; !(done.version === C.SCHEMA_VERSION && done.index) && Date.now() < end; ) {
      await new Promise((res) => setTimeout(res, 50));
      done = read1457(s.dbPath);
    }
    assert.equal(done.version, C.SCHEMA_VERSION, "the server builds the index after the busy writer is done");
    assert.equal(done.index, true);
    assert.deepEqual(done.rows.slice(0, at.rows.length), at.rows, "every row stays the same");
    assert.deepEqual(done.rows.slice(at.rows.length).map((row) => row.body), ["r1457 hook row"], "the writer's row is kept");
    const second = await client.request("tools/call", { name: "ctx_search", arguments: { queries: ["line"] }, _meta: CC_ENVELOPE });
    assert.notEqual(second.isError, true, second.content[0].text);
    await client.close();
  });

  // #1524, reported by @Lcstyle: the first ctx_* call took 12-18 minutes, all of it retention (one scan of the chunks,
  // trigram and line_units tables per expired source, inside the first call's store open). Retention is heavy store work,
  // so it runs after the reply (D-1457-AFTER-REPLY-1), and it still deletes the same sources: the expired ones, no row of
  // a recent source, and no chunk, trigram row or line unit left without its source.
  function seed1524(live, expired, rows, name = "h1524") {
    const home = join(root, name);
    const dir = join(home, "repo");
    mkdirSync(dir, { recursive: true });
    execFileSync("git", ["init", "-q", dir]);
    const env = { HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: dir, PATH: process.env.PATH ?? "" };
    const boot = { session_id: "boot", transcript_path: join(home, "t.jsonl"), cwd: dir, permission_mode: "default", hook_event_name: "SessionStart", source: "startup" };
    const hook = spawnSync(process.execPath, [join(bundleDir, "hook.mjs"), "--agent", "claude-code"], { cwd: dir, env, encoding: "utf8", input: JSON.stringify(boot) });
    assert.equal(hook.status, 0, hook.stderr);
    const base = join(home, ".context-mode", "projects");
    const dbPath = join(base, readdirSync(base)[0], "context.db");
    const db = new DatabaseSync(dbPath);
    try {
      const now = Date.now();
      const old = now - (C.RETENTION_IDLE_DAYS + 10) * C.MS_PER_DAY;
      const src = db.prepare("INSERT INTO sources(session_id, worktree, agent, kind, label, bytes_total, chunk_count, created_ts, created_at, accessed_ts) VALUES ('s-1524', ?, 'claude-code', 'content', ?, ?, ?, ?, '1970-01-01T00:00:00Z', ?)");
      const chunk = db.prepare("INSERT INTO chunks(source_id, session_id, worktree, agent, ord, body, title) VALUES (?, 's-1524', ?, 'claude-code', ?, ?, ?)");
      const tri = db.prepare("INSERT INTO chunks_tri(rowid, body, title) VALUES (?, ?, ?)");
      const unit = db.prepare("INSERT INTO line_units(body, source_id, session_id, ord) VALUES (?, ?, 's-1524', ?)");
      const span = db.prepare("UPDATE sources SET unit_lo = ?, unit_hi = ? WHERE id = ?");
      db.exec("BEGIN");
      for (let i = 0; i < live + expired; i++) {
        // Expired sources sit between the recent ones, as real retention finds them.
        const gone = i < 2 * Math.min(live, expired) ? i % 2 === 0 : expired > live;
        const label = (gone ? "gone-" : "live-") + i;
        const word = gone ? "expiredword" : "keptword";
        const ts = gone ? old - i : now - i;
        const id = Number(src.run(dir, label, rows * 300, rows, ts, ts).lastInsertRowid);
        let lo = null;
        let hi = null;
        for (let k = 0; k < rows; k++) {
          const body = (word + " " + label + " row " + k + " ").padEnd(300, "lorem ipsum dolor sit amet ");
          const rid = Number(chunk.run(id, dir, k, body, "Heading " + k).lastInsertRowid);
          tri.run(rid, body, "Heading " + k);
          hi = Number(unit.run(body.slice(0, 120), id, k).lastInsertRowid);
          lo ??= hi;
        }
        span.run(lo, hi, id);
      }
      db.exec("COMMIT");
    } finally {
      db.close();
    }
    return { env, dir, dbPath };
  }
  const read1524 = (dbPath) => {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const n = (sql) => db.prepare(sql).get().n;
      return {
        expired: n("SELECT COUNT(*) AS n FROM sources WHERE label LIKE 'gone-%'"),
        live: n("SELECT COUNT(*) AS n FROM sources WHERE label LIKE 'live-%'"),
        liveChunks: n("SELECT COUNT(*) AS n FROM chunks WHERE chunks MATCH 'keptword'"),
        liveUnits: n("SELECT COUNT(*) AS n FROM line_units WHERE line_units MATCH 'keptword'"),
        liveTri: n("SELECT COUNT(*) AS n FROM chunks_tri WHERE chunks_tri MATCH 'keptword'"),
        orphanChunks: n("SELECT COUNT(*) AS n FROM chunks WHERE source_id NOT IN (SELECT id FROM sources)"),
        orphanUnits: n("SELECT COUNT(*) AS n FROM line_units WHERE source_id NOT IN (SELECT id FROM sources)"),
        goneTri: n("SELECT COUNT(*) AS n FROM chunks_tri WHERE chunks_tri MATCH 'expiredword'"),
      };
    } finally {
      db.close();
    }
  };

  test("#1524 claude-code: the first ctx_execute on a store with many expired sources replies before retention; the server deletes the same expired sources after the reply and keeps every recent row", { timeout: 60000 }, async (t) => {
    const [live, expired, rows] = [40, 60, 20];
    const s = seed1524(live, expired, rows);
    const kept = { live, liveChunks: live * rows, liveUnits: live * rows, liveTri: live * rows, orphanChunks: 0, orphanUnits: 0 };
    assert.deepEqual(read1524(s.dbPath), { expired, ...kept, goneTri: expired * rows });
    const client = spawnBundle(join(bundleDir, "server.mjs"), s.env, ["--agent", "claude-code"], { cwd: s.dir });
    t.after(() => client.kill());
    await client.request("server/discover", { _meta: CC_ENVELOPE });
    const r = await client.request("tools/call", { name: "ctx_execute", arguments: { language: "javascript", code: "console.log('r1524 first call')" }, _meta: CC_ENVELOPE });
    assert.notEqual(r.isError, true, r.content[0].text);
    assert.ok(r.content[0].text.includes("r1524 first call"), r.content[0].text);
    assert.equal(read1524(s.dbPath).expired, expired, "the first reply came back before retention: no expired source is deleted inside the call");
    let done = read1524(s.dbPath);
    for (const end = Date.now() + 4 * C.DB_TIMEOUT_MS; done.expired > 0 && Date.now() < end; ) {
      await new Promise((res) => setTimeout(res, 50));
      done = read1524(s.dbPath);
    }
    assert.deepEqual(done, { expired: 0, ...kept, goneTri: 0 }, "after the reply the expired sources and all their rows go, every recent row stays");
    const found = await client.request("tools/call", { name: "ctx_search", arguments: { queries: ["keptword"] }, _meta: CC_ENVELOPE });
    assert.notEqual(found.isError, true, found.content[0].text);
    assert.ok(found.content[0].text.includes("keptword"), found.content[0].text);
    await client.close();
  });

  // #1424 D-1424-UPKEEP-1: a store kept every page it ever used, and nothing bounded its journal text. After the first reply the server takes the old long tool text the size cap has no room for and gives the space
  // back to the disk, with no setting; every row, every recent text and every source inside the rule stays.
  test("#1424 claude-code: after the first reply a store over the size cap gives the space of its old tool text back to the disk; recent rows stay and ctx_purge shrinks it again", { timeout: 240000 }, async (t) => {
    const [live, expired, rows] = [10, 10, 10];
    const s = seed1524(live, expired, rows, "h1424");
    const size = () => statSync(s.dbPath).size;
    const db = new DatabaseSync(s.dbPath, { timeout: C.DB_TIMEOUT_MS });
    t.after(() => { if (db.isOpen) db.close(); });
    const old = Date.now() - (C.RETENTION_IDLE_DAYS + 10) * C.MS_PER_DAY;
    const ev = db.prepare("INSERT INTO events(session_id, worktree, agent, kind, tool, key, ok, bytes, body, turn, sandbox_bytes, returned_bytes, created_at, accessed_at) VALUES (?, ?, 'claude-code', 'cmd', 'Bash', 'Bash:make', 1, ?, ?, 1, ?, 10, ?, ?)");
    const text = "journal text ".repeat(5000); // 65 KB
    const fill = (sid, n, at) => { db.exec("BEGIN"); for (let i = 0; i < n; i++) ev.run(sid, s.dir, text.length, text, text.length, at, at); db.exec("COMMIT"); };
    fill("s-old", 1000, old);
    const room = 4e6; // what the cap leaves for the journal: the starts of the old texts, and a few whole ones
    db.prepare("INSERT INTO sources(session_id, worktree, agent, kind, label, bytes_total, chunk_count, created_ts, created_at, accessed_ts) VALUES ('s-cap', ?, 'claude-code', 'content', 'cap', ?, 0, ?, '1970-01-01T00:00:00Z', ?)").run(s.dir, C.RETENTION_SIZE_CAP_BYTES - room, Date.now(), Date.now());
    fill("s-1524", 5, Date.now() - 60000);
    db.exec("PRAGMA wal_checkpoint(PASSIVE)");
    const before = size();
    assert.ok(before > 60e6, `${before} B`);
    const until = async (ok) => { for (const end = Date.now() + 90000; !ok() && Date.now() < end; ) await new Promise((r) => setTimeout(r, 50)); }; // each slice is flushed: a Windows CI disk takes 12 s for 26 MB
    const client = spawnBundle(join(bundleDir, "server.mjs"), s.env, ["--agent", "claude-code"], { cwd: s.dir });
    t.after(() => client.kill());
    await client.request("server/discover", { _meta: CC_ENVELOPE });
    const call = async (name, args) => {
      const r = await client.request("tools/call", { name, arguments: args, _meta: CC_ENVELOPE });
      assert.notEqual(r.isError, true, r.content[0].text);
      return r.content[0].text;
    };
    await call("ctx_execute", { language: "javascript", code: "console.log('r1424')" });
    await until(() => size() < before / 8);
    assert.ok(size() < before / 8, `context.db is ${size()} B, ${before} B before`);
    const olds = db.prepare("SELECT COUNT(*) AS n, SUM(body LIKE 'journal text %no longer stored%') AS gone, SUM(key = 'Bash:make' AND sandbox_bytes > 0) AS whole FROM events WHERE session_id = 's-old'").get();
    assert.ok(olds.gone >= 950 && olds.gone < 1000, `${olds.gone} of 1000 old texts shortened: the cap has room for the rest`);
    assert.deepEqual([olds.n, olds.whole], [1000, 1000], "every old row keeps its key and counters");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM events WHERE session_id = 's-1524' AND octet_length(body) = ?").get(text.length).n, 5, "recent journal text stays");
    const kept = { live, liveChunks: live * rows, liveUnits: live * rows, liveTri: live * rows, orphanChunks: 0, orphanUnits: 0 };
    assert.deepEqual(read1524(s.dbPath), { expired: 0, ...kept, goneTri: 0 });
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");

    fill("s-1524", 1000, Date.now() - 60000);
    db.exec("PRAGMA wal_checkpoint(PASSIVE)");
    const full = size();
    assert.ok(full > 60e6, `${full} B`);
    await call("ctx_purge", { session: "s-1524" });
    await until(() => size() < full / 6);
    assert.ok(size() < full / 6, `context.db is ${size()} B after the purge, ${full} B before`);
    await client.close();
  });

  // The purge had deleted its rows; only the plan of the upkeep after it read the owner files.
  test("#1424 claude-code: ctx_purge answers with what it deleted when the owner files cannot be read", async (t) => {
    const s = seed1524(2, 0, 1, "h1424-owners");
    const client = spawnBundle(join(bundleDir, "server.mjs"), s.env, ["--agent", "claude-code"], { cwd: s.dir });
    t.after(() => client.kill());
    await client.request("server/discover", { _meta: CC_ENVELOPE });
    const call = (name, args) => client.request("tools/call", { name, arguments: args, _meta: CC_ENVELOPE });
    await call("ctx_execute", { language: "javascript", code: "console.log('r1424')" });
    const owners = join(s.dbPath, "..", "owners");
    rmSync(owners, { recursive: true });
    writeFileSync(owners, "");
    const r = await call("ctx_purge", { session: "s-1524" });
    assert.notEqual(r.isError, true, r.content[0].text);
    assert.equal(read1524(s.dbPath).live, 0);
    await client.close();
  });

  test("#1398 claude-code: a call inside the project completes in one round (no roots round trip)", async (t) => {
    writeFileSync(join(repo, "r1398-in.md"), "# In project\n");
    const client = await ccClient(t);
    const { r, round } = await ccCall(client, "ctx_index", { path: "r1398-in.md" }, [repo]);
    assert.notEqual(r.isError, true, r.content[0].text);
    assert.equal(round, 1, "an in-project call must not ask the host for roots");
    await client.close();
  });

  // #1436: Claude Code gives each session a scratchpad folder outside the project and tells the agent to use it for
  // temp files ("Scratchpad files for current session are allowed for reading/writing", no prompt). Claude Code 2.1.331
  // builds it as <CLAUDE_CODE_TMPDIR or /tmp>/claude-<uid>/<cwd slug>/<CLAUDE_CODE_SESSION_ID>/scratchpad (mode 0700)
  // and does not list it in roots/list, so it is a host-granted folder the #1398 roots path never sees. The current
  // session's scratchpad is inside the boundary by default (one round, no roots round trip); another session's
  // scratchpad and the rest of the tmp root stay OUTSIDE_ROOT.
  const ccScratch = (t, sid, file, text) => {
    const tmpRoot = realpathSync.native(mkdtempSync(join(tmpdir(), "cm-1436-")));
    t.after(() => rmSync(tmpRoot, { recursive: true, force: true }));
    const slug = [...repo].map((c) => ("0" <= c && c <= "9") || ("A" <= c && c <= "Z") || ("a" <= c && c <= "z") ? c : "-").join("");
    const pad = (id) => {
      const d = join(tmpRoot, `claude-${process.getuid()}`, slug, id, "scratchpad");
      mkdirSync(d, { recursive: true, mode: 0o700 });
      writeFileSync(join(d, file), text);
      return d;
    };
    return { tmpRoot, pad: pad(sid), otherPad: pad(sid + "-other"), env: { CLAUDE_CODE_TMPDIR: tmpRoot, CLAUDE_CODE_SESSION_ID: sid } };
  };
  const posixOnly = { skip: process.platform === "win32" ? "Claude Code's scratchpad path uses the POSIX uid" : false };

  test("#1436 claude-code: ctx_index indexes a file in the session scratchpad in one round, with no roots round trip", posixOnly, async (t) => {
    const s = ccScratch(t, "sess-1436-a", "log.md", "# Log\n\nr1436 scratchpad\n");
    const client = await ccClient(t, s.env);
    const { r, round } = await ccCall(client, "ctx_index", { path: join(s.pad, "log.md") }, [repo]);
    assert.notEqual(r.isError, true, r.content[0].text);
    assert.ok(r.content[0].text.startsWith("Indexed "), r.content[0].text);
    assert.equal(round, 1, "the session scratchpad must not need a roots round trip");
    await client.close();
  });

  test("#1436 claude-code: ctx_execute(file=) reads a file in the session scratchpad", posixOnly, async (t) => {
    const s = ccScratch(t, "sess-1436-b", "notes.txt", "r1436-marker\n");
    const client = await ccClient(t, s.env);
    const code = "console.log(require('fs').readFileSync(process.env.CTX_FILE, 'utf8').trim())";
    const { r, round } = await ccCall(client, "ctx_execute", { language: "javascript", code, file: join(s.pad, "notes.txt") }, [repo]);
    assert.notEqual(r.isError, true, r.content[0].text);
    assert.ok(r.content[0].text.includes("r1436-marker"), r.content[0].text);
    assert.equal(round, 1, "the session scratchpad must not need a roots round trip");
    await client.close();
  });

  test("#1436 claude-code: another session's scratchpad and the rest of the tmp root stay outside", posixOnly, async (t) => {
    const s = ccScratch(t, "sess-1436-c", "log.md", "# Log\n");
    writeFileSync(join(s.tmpRoot, "loose.md"), "# loose\n");
    const client = await ccClient(t, s.env);
    for (const p of [join(s.otherPad, "log.md"), join(s.tmpRoot, "loose.md")]) {
      const { r } = await ccCall(client, "ctx_index", { path: p }, [repo]);
      assert.equal(r.isError, true, p + ": " + r.content[0].text);
      assert.ok(oneLine(r.content[0].text), r.content[0].text);
    }
    await client.close();
  });

  // #1633: the session id guard took "\\" (on POSIX a plain file name character, so a folder named "a\\b" with the
  // scratchpad layout under it was granted), and a claude-<uid> folder this uid owns but cannot list threw out of the
  // call (readdirSync), so a path= call outside the project failed with an internal error, not the boundary line.
  const AS_USER = posixOnly.skip || (process.getuid() === 0 && "a root user lists every folder");
  test("[#1633] D-1633-SCRATCHPAD-GUARD-1: a session id with a backslash gets no scratchpad, and an unlistable user folder is no scratchpad", { skip: AS_USER }, async (t) => {
    const s = ccScratch(t, "a\\b", "log.md", "# Log\n");
    let client = await ccClient(t, s.env);
    let res = await ccCall(client, "ctx_index", { path: join(s.pad, "log.md") }, [repo]);
    await client.close();
    assert.equal(res.r.isError, true, "a backslash id is never a Claude Code session id: " + res.r.content[0].text);
    const u = ccScratch(t, "sess-1633", "log.md", "# Log\n");
    const userDir = join(u.tmpRoot, `claude-${process.getuid()}`);
    client = await ccClient(t, u.env);
    chmodSync(userDir, 0o300);
    try {
      res = await ccCall(client, "ctx_index", { path: join(u.tmpRoot, "loose.md") }, [repo]);
    } finally {
      chmodSync(userDir, 0o700);
      await client.close();
    }
    assert.equal(res.r.isError, true, res.r.content[0].text);
    assert.equal(res.r.content[0].text.includes("Internal error"), false, "the boundary line, not an internal error: " + res.r.content[0].text);
    assert.ok(oneLine(res.r.content[0].text), res.r.content[0].text);
  });

  // #1491: Claude Code 2.1.337 and later (2.1.346 in the report) can put the scratchpad at
  // <CLAUDE_CODE_TMPDIR or /tmp>/claude-<uid>/s/<12 digits>/scratchpad instead. The 12 digits come from the session id;
  // Claude Code 2.1.337 cli: b8t(sid) = String(sha256(sid.toLowerCase()).readBigUInt64BE() % 10n**12n).padStart(12, "0").
  // The ids below are that host function's output for these session ids (known-good literals, not recomputed here).
  // As in the report, the session's <slug>/<sid>/ folder exists (started/, tasks/) with no scratchpad in it.
  const SHORT_ID = { "sess-1491-a": "682865243779", "sess-1491-b": "818571057489", "sess-1491-c": "008529332270" };
  const ccShortScratch = (t, sid, file, text) => {
    const tmpRoot = realpathSync.native(mkdtempSync(join(tmpdir(), "cm-1491-")));
    t.after(() => rmSync(tmpRoot, { recursive: true, force: true }));
    const userDir = join(tmpRoot, `claude-${process.getuid()}`);
    const slug = [...repo].map((c) => ("0" <= c && c <= "9") || ("A" <= c && c <= "Z") || ("a" <= c && c <= "z") ? c : "-").join("");
    for (const d of ["started", "tasks"]) mkdirSync(join(userDir, slug, sid, d), { recursive: true, mode: 0o700 });
    const pad = (id) => {
      const d = join(userDir, "s", id, "scratchpad");
      mkdirSync(d, { recursive: true, mode: 0o700 });
      writeFileSync(join(d, file), text);
      return d;
    };
    return { tmpRoot, userDir, pad: pad(SHORT_ID[sid]), env: { CLAUDE_CODE_TMPDIR: tmpRoot, CLAUDE_CODE_SESSION_ID: sid } };
  };

  test("#1491 claude-code: ctx_execute(file=) reads a file in the session scratchpad at s/<12 digits>/scratchpad in one round", posixOnly, async (t) => {
    const s = ccShortScratch(t, "sess-1491-a", "agent_issue.md", Array.from({ length: 257 }, (_, i) => "line " + i).join("\n") + "\n");
    const client = await ccClient(t, s.env);
    const code = "console.log('r1491 lines ' + require('fs').readFileSync(process.env.CTX_FILE, 'utf8').split('\\n').length)";
    const { r, round } = await ccCall(client, "ctx_execute", { language: "javascript", code, file: join(s.pad, "agent_issue.md") }, [repo]);
    assert.notEqual(r.isError, true, r.content[0].text);
    assert.ok(r.content[0].text.includes("r1491 lines 258"), r.content[0].text);
    assert.equal(round, 1, "the session scratchpad must not need a roots round trip");
    await client.close();
  });

  test("#1491 claude-code: ctx_index indexes a file in the s/<12 digits>/scratchpad of a session whose id starts with zeros", posixOnly, async (t) => {
    const s = ccShortScratch(t, "sess-1491-c", "log.md", "# Log\n\nr1491 short scratchpad\n");
    assert.ok(s.pad.includes(join("s", "008529332270", "scratchpad")), s.pad);
    const client = await ccClient(t, s.env);
    const { r, round } = await ccCall(client, "ctx_index", { path: join(s.pad, "log.md") }, [repo]);
    assert.notEqual(r.isError, true, r.content[0].text);
    assert.ok(r.content[0].text.startsWith("Indexed "), r.content[0].text);
    assert.equal(round, 1, "the session scratchpad must not need a roots round trip");
    await client.close();
  });

  test("#1491 claude-code: another session's s/<12 digits>/scratchpad and a linked one stay outside", posixOnly, async (t) => {
    const s = ccShortScratch(t, "sess-1491-b", "log.md", "# Log\n");
    const other = join(s.userDir, "s", SHORT_ID["sess-1491-a"], "scratchpad");
    mkdirSync(other, { recursive: true, mode: 0o700 });
    writeFileSync(join(other, "log.md"), "# other session\n");
    const linked = outsideDir(t, "log.md", "# linked\n");
    rmSync(s.pad, { recursive: true, force: true });
    symlinkSync(linked, s.pad);
    const client = await ccClient(t, s.env);
    for (const p of [join(other, "log.md"), join(s.pad, "log.md")]) {
      const { r } = await ccCall(client, "ctx_index", { path: p }, [repo]);
      assert.equal(r.isError, true, p + ": " + r.content[0].text);
      assert.ok(oneLine(r.content[0].text), r.content[0].text);
    }
    await client.close();
  });

  test("#1398 codex: ctx_index indexes a folder from --add-dir / writable_roots (sandbox-state-meta write entry)", async (t) => {
    const added = outsideDir(t, "guide.md", "# Guide\n\nr1398 codex added folder\n");
    const client = codexClient(repo);
    t.after(() => client.kill());
    await hello(client);
    const r = await client.request("tools/call", { name: "ctx_index", arguments: { path: join(added, "guide.md") }, _meta: codexGrant(added) });
    assert.notEqual(r.isError, true, r.content[0].text);
    assert.ok(r.content[0].text.startsWith("Indexed "), r.content[0].text);
    await client.close();
  });

  test("#1398 codex: the read-only disk root and the tmp entries grant nothing; the error says how to add a folder", async (t) => {
    const added = outsideDir(t, "guide.md", "# Guide\n");
    const other = outsideDir(t, "secret.md", "# not granted\n"); // under tmpdir: the tmpdir/slash_tmp entries must not count
    const client = codexClient(repo);
    t.after(() => client.kill());
    await hello(client);
    const r = await client.request("tools/call", { name: "ctx_index", arguments: { path: join(other, "secret.md") }, _meta: codexGrant(added) });
    assert.equal(r.isError, true, r.content[0].text);
    const text = r.content[0].text;
    assert.ok(oneLine(text), text);
    assert.ok(text.includes("add-dir"), "the error must say how to add a folder to the session: " + text);
    await client.close();
  });

  // #1652: codex-cli 0.180.0 with sandbox_mode = "danger-full-access" sends permissionProfile {type: "disabled"} on each call.
  const codexProfile = (permissionProfile) => ({ [SANDBOX_META]: { sandboxCwd: pathToFileURL(repo).href, permissionProfile } });
  test("#1652 codex: with Full Access, ctx_index and ctx_execute(file=) read one file outside the project; a folder stays outside", async (t) => {
    const shared = outsideDir(t, "guide.md", "# Guide\n\nr1652 shared instructions\n");
    const file = join(shared, "guide.md");
    const client = spawnBundle(join(bundleDir, "server.mjs"), { HOME: root, USERPROFILE: root, PATH: process.env.PATH }, ["--agent", "codex"], { cwd: repo });
    t.after(() => client.kill());
    await hello(client);
    const call = async (name, args, profile) => (await client.request("tools/call", { name, arguments: args, _meta: codexProfile(profile) }));
    const full = { type: "disabled" };
    const run = { file, language: "javascript", code: "console.log(require('fs').readFileSync(process.env.CTX_FILE, 'utf8').length)" };
    const read = await call("ctx_execute", run, full);
    assert.notEqual(read.isError, true, read.content[0].text);
    assert.ok(read.content[0].text.includes("35"), read.content[0].text);
    const indexed = await call("ctx_index", { path: file }, full);
    assert.ok(indexed.content[0].text.startsWith("Indexed "), indexed.content[0].text);
    const missing = await call("ctx_index", { path: join(shared, "gone.md") }, full);
    assert.ok(missing.isError === true && missing.content[0].text.includes("pass an existing file"), missing.content[0].text);
    const folder = await call("ctx_index", { path: shared }, full);
    assert.ok(folder.isError === true && folder.content[0].text.includes("pass one file"), "a folder walk has no limit: " + folder.content[0].text);
    // Any other profile, or none, grants nothing more than before.
    for (const profile of [undefined, null, "disabled", {}, { type: "external" }, { type: "managed" }, { type: "managed", file_system: { type: "restricted", entries: [{ path: { type: "special", value: { kind: "root" } }, access: "read" }] } }]) {
      for (const [name, args] of [["ctx_index", { path: file }], ["ctx_execute", run]]) {
        const r = await call(name, args, profile);
        assert.ok(r.isError === true && r.content[0].text.includes("is outside the project"), name + " " + JSON.stringify(profile) + ": " + r.content[0].text);
      }
    }
    await client.close();
  });

  // #1411: a zcode hook row and a zcode MCP call from the same ZCode session land in one session, so ctx_stats
  // reports "This session" with the hook-journaled shell call.
  test("zcode: a hook row and an MCP call with ZCode's _meta session_id share one session (ctx_stats This session)", async (t) => {
    const sid = "sess_zc_e2e_1411";
    const big = Array.from({ length: 300 }, (_, i) => `commit ${i.toString(16).padStart(40, "0")} line ${i}`).join("\n");
    const hook = spawnSync(process.execPath, [join(bundleDir, "hook.mjs"), "--agent", "zcode"], {
      cwd: repo, env: { ...process.env, HOME: root, USERPROFILE: root, CLAUDE_CODE_SESSION_ID: "" }, encoding: "utf8",
      input: JSON.stringify({ hook_event_name: "PostToolUse", session_id: sid, cwd: repo, tool_name: "Bash", tool_input: { command: "git log" }, tool_use_id: "z1", tool_response: { stdout: big, stderr: "", interrupted: false, isImage: false } }),
    });
    assert.equal(hook.status, 0, hook.stderr);
    const client = spawnBundle(join(bundleDir, "server.mjs"), { HOME: root, USERPROFILE: root }, ["--agent", "zcode"], { cwd: repo });
    t.after(() => client.kill());
    await client.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "zcode", version: "0" } });
    client.notify("notifications/initialized");
    const meta = { trace_id: "t-1", session_id: sid, turn_id: "u-1", "com.zcode/request-context": { trace_id: "t-1", session_id: sid } };
    const r = await client.request("tools/call", { name: "ctx_stats", arguments: {}, _meta: meta });
    assert.notEqual(r.isError, true, r.content[0].text);
    assert.ok(r.content[0].text.includes("This session · 1 call"), r.content[0].text);
    await client.close();
  });

  test("a codex server started in the workspace (npm route) keeps using its cwd, no _meta needed", async (t) => {
    const client = codexClient(repo);
    t.after(() => client.kill());
    await hello(client);
    const r = await client.request("tools/call", { name: "ctx_index", arguments: { path: "application.log" } });
    assert.notEqual(r.isError, true, r.content[0].text);
    await client.close();
  });

  // #1458 (Zed, macOS, 2.2.7): Zed is in UNSUPPORTED_HOSTS (no hooks), and D-UNSUPPORTED-HOSTS-1 tells it "The MCP server
  // runs here". Zed's context_servers entry from v1 (#869) is `{ "command": "context-mode", "args": [] }`: the bare bin,
  // stdin a pipe, no --agent. v1.0.169 started the MCP server there; the project is the folder Zed spawns the server in.
  const zedHello = (client) => client.request("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "Zed", version: "0.214.7" } });
  const zedRun = async (client) => {
    await zedHello(client);
    client.notify("notifications/initialized");
    return client.request("tools/call", { name: "ctx_execute", arguments: { language: "javascript", code: "console.log('zed-1458-ok')" } });
  };

  test("#1458 zed: bare `context-mode` (args []) with a piped stdin answers initialize and runs ctx_execute", { timeout: 30000 }, async (t) => {
    const client = spawnBundle(join(bundleDir, "cli.mjs"), { HOME: root, USERPROFILE: root, PATH: process.env.PATH ?? "" }, [], { cwd: repo });
    t.after(() => client.kill());
    const r = await Promise.race([zedRun(client), new Promise((_, rej) => setTimeout(() => rej(new Error("no JSON-RPC answer: bare context-mode printed help")), 10000))]);
    assert.notEqual(r.isError, true, r.content[0].text);
    assert.ok(r.content[0].text.includes("zed-1458-ok"), r.content[0].text);
    await client.close();
  });

  test("#1458 zed: `context-mode server` with no --agent uses the spawn folder as the project, so ctx_execute answers", { timeout: 30000 }, async (t) => {
    const client = spawnBundle(join(bundleDir, "server.mjs"), { HOME: root, USERPROFILE: root, PATH: process.env.PATH ?? "" }, [], { cwd: repo });
    t.after(() => client.kill());
    const r = await zedRun(client);
    assert.notEqual(r.isError, true, r.content[0].text);
    assert.ok(r.content[0].text.includes("zed-1458-ok"), r.content[0].text);
    await client.close();
  });

  // #1529 (@GratefulDave, 2.2.20, darwin-arm64): `context-mode server --agent omp` (and --agent pi), started in the git
  // workspace, answered every tool call with "Project source pi:ctx.cwd is missing. Fix: run ctx_doctor." (58 B), and
  // ctx_doctor D7 said FAIL. pi and omp declare pi:ctx.cwd (ADR-0026; docs/architecture/modules/02-store.md project source
  // table). On the MCP route the dir the server works in is workspaceCwdOf (the host's _meta workspace, else the spawn cwd,
  // never the bundle dir), the same one source the hook path passes as piCwd (D-HA-PI-PROJECT-1); D7 compares the project
  // worktree against it (D-R38-PI-D7-1). A server spawned in its own bundle dir still has no project.
  const hello1529 = async (client, agent) => {
    await client.request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: agent, version: "0" } });
    client.notify("notifications/initialized");
  };
  for (const agent of ["omp", "pi"]) {
    test(`[#1529] ${agent}: a server started in the workspace resolves the project: ctx_doctor D7 PASS and ctx_index answers`, { timeout: 60000 }, async (t) => {
      const work = join(root, `ws-1529-${agent}`);
      mkdirSync(work);
      execFileSync("git", ["init", "-q", work]);
      writeFileSync(join(work, "notes-1529.md"), "# Notes\nthe workspace file of #1529\n");
      const client = spawnBundle(join(bundleDir, "server.mjs"), { HOME: root, USERPROFILE: root, PATH: process.env.PATH ?? "" }, ["--agent", agent], { cwd: work });
      t.after(() => client.kill());
      await hello1529(client, agent);
      const doc = await client.request("tools/call", { name: "ctx_doctor", arguments: {} });
      const report = doc.content[0].text;
      assert.ok(report.includes("| D7 project and worktree | PASS |"), `D7 passes for the workspace the server runs in:\n${report}`);
      assert.ok(!report.includes("pi:ctx.cwd is missing"), report);
      const idx = await client.request("tools/call", { name: "ctx_index", arguments: { path: "notes-1529.md" } });
      assert.notEqual(idx.isError, true, idx.content[0].text);
      await client.close();
    });
  }

  test("[#1529] omp: a server spawned in its own bundle dir has no project: NO_PROJECT, never the plugin dir as a project", { timeout: 60000 }, async (t) => {
    const client = spawnBundle(join(bundleDir, "server.mjs"), { HOME: root, USERPROFILE: root, PATH: process.env.PATH ?? "" }, ["--agent", "omp"], { cwd: bundleDir });
    t.after(() => client.kill());
    await hello1529(client, "omp");
    const idx = await client.request("tools/call", { name: "ctx_index", arguments: { content: "one line", source: "t-1529" } });
    assert.equal(idx.isError, true, idx.content[0].text);
    assert.equal(idx.content[0].text, ERROR_TEXT.NO_PROJECT.replace("<kind>", "pi:ctx.cwd"));
    await client.close();
  });

  // #1646 D-1646-COPILOT-SESSION-CWD-1: Copilot CLI (1.0.129, probed live) starts a plugin's MCP server in the plugin dir
  // (cwd ${PLUGIN_ROOT}), lists no roots and sends no workspace in _meta; the session's folder is the env var
  // COPILOT_SESSION_CWD. A copilot-cli server spawned in its own bundle dir takes that folder as the project; without it
  // the bundle dir is still never a project (NO_PROJECT).
  test("[#1646] D-1646-COPILOT-SESSION-CWD-1: copilot-cli started in its bundle dir takes COPILOT_SESSION_CWD as the project", { timeout: 60000 }, async (t) => {
    const work = join(root, "ws-1646");
    mkdirSync(work);
    execFileSync("git", ["init", "-q", work]);
    writeFileSync(join(work, "notes-1646.md"), "# Notes\nthe workspace file of #1646\n");
    const base = { HOME: root, USERPROFILE: root, PATH: process.env.PATH ?? "" };
    const client = spawnBundle(join(bundleDir, "server.mjs"), { ...base, COPILOT_SESSION_CWD: work }, ["--agent", "copilot-cli"], { cwd: bundleDir });
    t.after(() => client.kill());
    await hello1529(client, "copilot-cli");
    const idx = await client.request("tools/call", { name: "ctx_index", arguments: { path: "notes-1646.md" } });
    assert.notEqual(idx.isError, true, idx.content[0].text);
    const doc = await client.request("tools/call", { name: "ctx_doctor", arguments: {} });
    assert.ok(doc.content[0].text.includes("| D7 project and worktree | PASS |"), doc.content[0].text);
    await client.close();
    const bare = spawnBundle(join(bundleDir, "server.mjs"), base, ["--agent", "copilot-cli"], { cwd: bundleDir });
    t.after(() => bare.kill());
    await hello1529(bare, "copilot-cli");
    const none = await bare.request("tools/call", { name: "ctx_index", arguments: { content: "one line", source: "t-1646" } });
    assert.equal(none.content[0].text, ERROR_TEXT.NO_PROJECT.replace("<kind>", "arg:--agent+cwd"), "no session folder: still no project");
    await bare.close();
  });

  // D-WIN-EXIT-1 (CI runs 48820781929, 48527793063: "bundle did not exit in 2000ms" on windows-latest). The trace of all 31
  // red probe runs: stdin EOF, then shutdown's closeDb ran PRAGMA wal_checkpoint(PASSIVE) and the last-connection close,
  // each a sync fsync on the main thread; a throttled runner disk took 0.38-4.9 s, past GP9 "exit < 2 s"
  // (EXIT_SIGTERM_MS). The preload stands in for that disk on every OS: after stdin EOF each node:sqlite call sleeps
  // 3 s. A FULL-synced WAL is durable, so the exit path does no SQLite work and the next open replays the WAL.
  test("[D-WIN-EXIT-1] GP9: after stdin EOF the server does no SQLite work, so a 3 s disk still exits in 2 s; the next open reads the row", { timeout: 60000 }, async (t) => {
    const work = join(root, "win-exit");
    mkdirSync(work);
    execFileSync("git", ["init", "-q", work]);
    const preload = join(root, "slow-disk-after-eof.mjs");
    writeFileSync(preload, [
      "import { DatabaseSync, StatementSync } from 'node:sqlite';",
      "let eof = false;",
      "process.stdin.prependOnceListener('end', () => { eof = true; });",
      "const nap = new Int32Array(new SharedArrayBuffer(4));",
      "const slow = (fn) => function (...a) { if (eof) Atomics.wait(nap, 0, 0, 3000); return fn.apply(this, a); };",
      "for (const k of ['exec', 'close', 'prepare']) DatabaseSync.prototype[k] = slow(DatabaseSync.prototype[k]);",
      "for (const k of ['run', 'get', 'all']) StatementSync.prototype[k] = slow(StatementSync.prototype[k]);",
    ].join("\n"));
    const env = { HOME: root, USERPROFILE: root, NODE_OPTIONS: "--import=" + pathToFileURL(preload).href };
    const projects = join(root, ".context-mode", "projects");
    const had = existsSync(projects) ? readdirSync(projects) : [];
    const client = spawnBundle(join(bundleDir, "server.mjs"), env, ["--agent", "opencode"], { cwd: work });
    t.after(() => client.kill());
    await client.request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "win-exit", version: "0" } });
    const r = await client.request("tools/call", { name: "ctx_index", arguments: { content: "WIN_EXIT_CANARY value=1457", source: "win-exit" } });
    assert.notEqual(r.isError, true, r.content[0].text);
    await client.close(); // throws "bundle did not exit in 2000ms" when the exit path waits on the disk
    const key = readdirSync(projects).filter((d) => !had.includes(d));
    assert.equal(key.length, 1, key.join(","));
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(join(projects, key[0], "context.db"));
    try {
      const row = db.prepare("SELECT count(*) AS n FROM events WHERE tool = 'ctx_index'").get();
      assert.equal(row.n, 1, "the journal row of the call survives the exit (WAL replay)");
    } finally {
      db.close();
    }
  });

  // #1561 D-1561-EXIT-DRAIN-1 (DeepSeek Harness batch client, 2.2.21 regression from 2.2.20): a client writes initialize,
  // notifications/initialized and a tools/call, then closes stdin. Since the own-call journal row went to a writer thread
  // (f9c55474), the call awaits a thread round trip, so stdin 'end' ran first: the transport closed and the guard sent
  // SIGTERM before the accepted call's reply was written. Every request read before EOF gets its reply, then the exit.
  test("[D-1561-EXIT-DRAIN-1] a request read before stdin EOF gets its reply before the exit (write, then close stdin)", { timeout: 60000 }, () => {
    const work = join(root, "eof-drain");
    mkdirSync(work);
    execFileSync("git", ["init", "-q", work]);
    const input = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "eof-drain", version: "0" } } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "ctx_search", arguments: { queries: ["marker"] } } },
      { jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "ctx_index", arguments: { content: "EOF_DRAIN_CANARY", source: "eof-drain" } } },
    ].map((m) => JSON.stringify(m) + "\n").join("");
    for (let run = 0; run < 3; run++) {
      const t0 = Date.now();
      const r = spawnSync(process.execPath, [join(bundleDir, "server.mjs"), "--agent", "opencode"], {
        input, cwd: work, encoding: "utf8", timeout: 30000, env: { ...process.env, HOME: root, USERPROFILE: root },
      });
      const ms = Date.now() - t0;
      const ids = r.stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l).id).filter((id) => id !== undefined);
      assert.deepEqual(ids.sort((a, b) => a - b), [1, 10, 11], `run ${run}: replies ${ids} (stderr ${r.stderr})`);
      assert.ok(ms < 1000 + C.EXIT_SIGTERM_MS, `run ${run}: exit took ${ms} ms`);
    }
  });

  // #1581: a frame over the SDK transport's 10 MB read cap closed the transport, which stopped reading the stdin copy
  // (D-1561-EXIT-DRAIN-1); the pipe's backpressure then held process.stdin, so its 'end' never came and the exit guard
  // never ran: no reply, no log, no exit. A transport that closes under the server now stops the server, and the cause
  // goes to stderr.
  test("[#1581] D-1581-TRANSPORT-LOST-1: a frame over the read cap ends the server with the cause on stderr, stdin still open", { timeout: 60000 }, async () => {
    const work = join(root, "oversize-frame");
    mkdirSync(work);
    execFileSync("git", ["init", "-q", work]);
    const child = spawn(process.execPath, [join(bundleDir, "server.mjs"), "--agent", "claude-code"], {
      cwd: work, env: { ...process.env, HOME: root, USERPROFILE: root }, stdio: ["pipe", "pipe", "pipe"],
    });
    child.stdin.on("error", () => {}); // the server stops reading: the rest of the big write fails
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    const exited = new Promise((resolve) => child.once("exit", (code, signal) => resolve({ code, signal })));
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "oversize", version: "0" } } }) + "\n");
    for (const end = Date.now() + 20000; !out.includes('"id":1') && Date.now() < end; ) await new Promise((r) => setTimeout(r, 25));
    assert.ok(out.includes('"id":1'), "initialize reply: " + out + err);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "ctx_index", arguments: { content: "x".repeat(11 * 1024 * 1024), source: "big" } } }) + "\n");
    const t0 = Date.now();
    const done = await Promise.race([exited, new Promise((r) => setTimeout(() => r(null), 15000))]);
    if (done === null) child.kill("SIGKILL");
    assert.notEqual(done, null, "the server is still running 15 s after the frame, with stdin open (stderr: " + err.slice(0, 300) + ")");
    assert.ok(Date.now() - t0 < 1000 + C.EXIT_SIGTERM_MS * 2, "exit took " + (Date.now() - t0) + " ms");
    assert.ok(err.includes("context-mode: MCP transport"), "stderr names the cause: " + err.slice(0, 300));
  });

  // D-WIN-EXIT-1 open item, T-F5 (CI probe run 49312616594: 1 in 350 Windows closes over 2000 ms). The trace of all 4 slow
  // closes: the own-call journal row of a cancelled ctx_execute was in its COMMIT (one WAL fsync, synchronous FULL) when
  // stdin EOF came; that COMMIT took 1.6-4.6 s on the main thread, so 'end' and SIGTERM waited for it. The preload stands
  // in for that disk on every OS: the COMMIT of the ctx_execute journal row sleeps 3 s. GP9 holds with the write in
  // flight, and a row committed before it survives (ADR-0002 transaction model: a COMMIT that has not ended leaves no row).
  test("[D-WIN-EXIT-1] GP9: a journal COMMIT in flight at stdin EOF on a 3 s disk still exits in 2 s; the committed row survives", { timeout: 60000 }, async (t) => {
    const work = join(root, "win-exit-inflight");
    mkdirSync(work);
    execFileSync("git", ["init", "-q", work]);
    const mark = join(root, "inflight-commit-started");
    const preload = join(root, "slow-journal-commit.mjs");
    writeFileSync(preload, [
      "import { DatabaseSync, StatementSync } from 'node:sqlite';",
      "import { writeFileSync } from 'node:fs';",
      "let row = false;",
      "const nap = new Int32Array(new SharedArrayBuffer(4));",
      "const run = StatementSync.prototype.run;",
      "StatementSync.prototype.run = function (...a) { if (this.sourceSQL.startsWith('INSERT INTO events') && a[4] === 'ctx_execute') row = true; return run.apply(this, a); };",
      "const exec = DatabaseSync.prototype.exec;",
      "DatabaseSync.prototype.exec = function (sql) { if (row && sql === 'COMMIT') { row = false; writeFileSync(" + JSON.stringify(mark) + ", 'x'); Atomics.wait(nap, 0, 0, 3000); } return exec.call(this, sql); };",
    ].join("\n"));
    const env = { HOME: root, USERPROFILE: root, NODE_OPTIONS: "--import=" + pathToFileURL(preload).href };
    const projects = join(root, ".context-mode", "projects");
    const had = existsSync(projects) ? readdirSync(projects) : [];
    const client = spawnBundle(join(bundleDir, "server.mjs"), env, ["--agent", "opencode"], { cwd: work });
    t.after(() => client.kill());
    await client.request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "win-exit-inflight", version: "0" } }); // id 1
    const r = await client.request("tools/call", { name: "ctx_index", arguments: { content: "WIN_INFLIGHT_CANARY value=1457", source: "win-exit" } }); // id 2
    assert.notEqual(r.isError, true, r.content[0].text);
    // T-F5: a ctx_execute with a live child, cancelled; its journal row is written after the tree kill. id 3.
    client.request("tools/call", { name: "ctx_execute", arguments: { language: "javascript", code: "setInterval(() => {}, 1000)" } }).catch(() => {});
    await new Promise((res) => setTimeout(res, 300));
    client.notify("notifications/cancelled", { requestId: 3 });
    const t0 = Date.now();
    while (!existsSync(mark) && Date.now() - t0 < 15000) await new Promise((res) => setTimeout(res, 5));
    assert.ok(existsSync(mark), "the ctx_execute journal COMMIT is in flight when stdin ends");
    await client.close(); // throws "bundle did not exit in 2000ms" when the exit waits on the in-flight COMMIT
    const key = readdirSync(projects).filter((d) => !had.includes(d));
    assert.equal(key.length, 1, key.join(","));
    const db = new DatabaseSync(join(projects, key[0], "context.db"));
    try {
      assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
      const row = db.prepare("SELECT count(*) AS n FROM events WHERE tool = 'ctx_index'").get();
      assert.equal(row.n, 1, "the row committed before EOF survives the exit");
    } finally {
      db.close();
    }
  });

  // #1614 D-1614-JOURNAL-WAIT-1: the reply waited on its own journal row with no clock, so a writer thread stuck in its
  // COMMIT (a stalled disk, a wedged worker) left the call unanswered and its computed reply lost. The preload stands in
  // for that writer: the COMMIT of the ctx_index row sleeps 20 s. The reply goes out once the bound passes, unchanged,
  // and the row still lands when the writer comes back.
  test("[#1614] D-1614-JOURNAL-WAIT-1: a stuck journal writer bounds the reply wait; the reply is intact and the row lands later", { timeout: 90000 }, async (t) => {
    const work = join(root, "journal-stall");
    mkdirSync(work);
    execFileSync("git", ["init", "-q", work]);
    const STALL_MS = 20000;
    const preload = join(root, "stuck-journal-commit.mjs");
    writeFileSync(preload, [
      "import { DatabaseSync, StatementSync } from 'node:sqlite';",
      "let row = false;",
      "const nap = new Int32Array(new SharedArrayBuffer(4));",
      "const run = StatementSync.prototype.run;",
      "StatementSync.prototype.run = function (...a) { if (this.sourceSQL.startsWith('INSERT INTO events') && a[4] === 'ctx_index') row = true; return run.apply(this, a); };",
      "const exec = DatabaseSync.prototype.exec;",
      `DatabaseSync.prototype.exec = function (sql) { if (row && sql === 'COMMIT') { row = false; Atomics.wait(nap, 0, 0, ${STALL_MS}); } return exec.call(this, sql); };`,
    ].join("\n"));
    const env = { HOME: root, USERPROFILE: root, NODE_OPTIONS: "--import=" + pathToFileURL(preload).href };
    const projects = join(root, ".context-mode", "projects");
    const had = existsSync(projects) ? readdirSync(projects) : [];
    const client = spawnBundle(join(bundleDir, "server.mjs"), env, ["--agent", "opencode"], { cwd: work });
    t.after(() => client.kill());
    await client.request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "journal-stall", version: "0" } });
    const t0 = Date.now();
    const r = await client.request("tools/call", { name: "ctx_index", arguments: { content: "JOURNAL_STALL_CANARY value=1614", source: "stall" } });
    const ms = Date.now() - t0;
    assert.notEqual(r.isError, true, r.content[0].text);
    assert.ok(r.content[0].text.startsWith("Indexed 1 source(s)"), r.content[0].text);
    const BOUND_MS = 2 * C.DB_TIMEOUT_MS; // past twice SQLite's busy wait the writer is stuck, not busy
    assert.ok(ms >= BOUND_MS - 500 && ms < STALL_MS - 2000, `the reply waits the bound, not the stuck COMMIT: ${ms} ms`);
    assert.equal(C.JOURNAL_REPLY_WAIT_MS, BOUND_MS);
    const key = readdirSync(projects).filter((d) => !had.includes(d));
    assert.equal(key.length, 1, key.join(","));
    const { DatabaseSync } = await import("node:sqlite");
    let n = 0;
    for (const end = Date.now() + STALL_MS + 15000; n === 0 && Date.now() < end; await new Promise((res) => setTimeout(res, 250))) {
      const db = new DatabaseSync(join(projects, key[0], "context.db"), { readOnly: true });
      try { n = db.prepare("SELECT count(*) AS n FROM events WHERE tool = 'ctx_index'").get().n; } finally { db.close(); }
    }
    assert.equal(n, 1, "the row lands when the writer comes back");
    const again = await client.request("tools/call", { name: "ctx_search", arguments: { queries: ["JOURNAL_STALL_CANARY"] } });
    assert.ok(again.content[0].text.includes("value=1614"), again.content[0].text);
    await client.close();
  });

  // D-ORPHAN-WAL-1 (tester, published next.34): "With the main DB deliberately removed and WAL left, doctor just repeats
  // 'run ctx_doctor'." A server is killed with rows still in its WAL, then only context.db goes away.
  async function orphanProject(name) {
    const work = join(root, name);
    mkdirSync(work);
    execFileSync("git", ["init", "-q", work]);
    const projects = join(root, ".context-mode", "projects");
    const had = existsSync(projects) ? readdirSync(projects) : [];
    const seed = spawnBundle(join(bundleDir, "server.mjs"), { HOME: root, USERPROFILE: root }, ["--agent", "opencode"], { cwd: work });
    await seed.request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "orphan", version: "0" } });
    const r = await seed.request("tools/call", { name: "ctx_index", arguments: { content: "REAL_WAL_CANARY value=614972", source: "canary" } });
    assert.notEqual(r.isError, true, r.content[0].text);
    seed.kill();
    await new Promise((res) => setTimeout(res, 200));
    const key = readdirSync(projects).filter((d) => !had.includes(d));
    assert.equal(key.length, 1, key.join(","));
    const projectDir = join(projects, key[0]);
    const db = join(projectDir, "context.db");
    assert.ok(existsSync(db + "-wal"), "WAL kept after SIGKILL");
    rmSync(db);
    const client = spawnBundle(join(bundleDir, "server.mjs"), { HOME: root, USERPROFILE: root }, ["--agent", "opencode"], { cwd: work });
    await client.request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "orphan", version: "0" } });
    const call = async (name, args) => (await client.request("tools/call", { name, arguments: args })).valueOf();
    return { projectDir, db, client, call, text: (r) => r.content.map((c) => c.text).join("\n") };
  }

  test("[D-ORPHAN-WAL-1] orphan WAL: a tool names the next step, ctx_doctor reports and moves the files aside, the second doctor PASSes", { timeout: 60000 }, async (t) => {
    const o = await orphanProject("orphan-heal");
    t.after(() => o.client.kill());
    const search = await o.call("ctx_search", { queries: ["REAL_WAL_CANARY"], scope: "project" });
    assert.equal(search.isError, true);
    assert.equal(o.text(search), ERROR_TEXT.DB_GONE);
    const d1 = await o.call("ctx_doctor", {});
    assert.notEqual(d1.isError, true, o.text(d1));
    const kept = readdirSync(o.projectDir).filter((n) => n.startsWith(C.ORPHAN_DIR_PREFIX));
    assert.equal(kept.length, 1, readdirSync(o.projectDir).join(","));
    assert.ok(o.text(d1).includes("D8"), o.text(d1));
    assert.ok(o.text(d1).includes(join(o.projectDir, kept[0], "context.db-wal")), o.text(d1));
    const d2 = await o.call("ctx_doctor", {});
    assert.notEqual(d2.isError, true, o.text(d2));
    assert.ok(o.text(d2).includes("| D8 context.db | PASS |"), o.text(d2));
    const again = await o.call("ctx_search", { queries: ["anything"], scope: "project" });
    assert.notEqual(again.isError, true, o.text(again));
    await o.client.close();
  });

  test("[D-ORPHAN-WAL-1] ctx_doctor keeps its report when the reply cannot be journaled, and says so in one line", { skip: process.platform === "win32" || process.getuid?.() === 0, timeout: 60000 }, async (t) => {
    const o = await orphanProject("orphan-locked");
    t.after(() => { chmodSync(o.projectDir, 0o755); o.client.kill(); });
    chmodSync(o.projectDir, 0o555); // the heal cannot move the files, so the journal open still meets DB_GONE
    const d1 = await o.call("ctx_doctor", {});
    const text = o.text(d1);
    assert.notEqual(d1.isError, true, text);
    assert.ok(text.includes("D8 context.db"), text);
    assert.ok(text.includes(C.JOURNAL_SKIPPED_LINE(ERROR_TEXT.DB_GONE)), text);
    assert.equal(text.split(ERROR_TEXT.DB_GONE).length - 1, 1, "the error shows once, in the journal line");
    chmodSync(o.projectDir, 0o755);
    await o.client.close();
  });

  const MCP_AGENTS = AGENT_IDS.filter((a) => a !== "pi" && a !== "opencode");

  test("every MCP host gets the same tools/list: required kept, example first, identical text", async () => {
    let first;
    for (const agent of MCP_AGENTS) {
      const client = spawnBundle(join(bundleDir, "server.mjs"), { HOME: root, USERPROFILE: root, CLAUDE_PROJECT_DIR: repo }, ["--agent", agent]);
      try {
        await client.request("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "0" } });
        const list = await client.request("tools/list", {});
        const view = list.tools.map((t) => ({ name: t.name, description: t.description, required: t.inputSchema.required ?? [] }));
        const search = list.tools.find((t) => t.name === "ctx_search");
        assert.deepEqual(search.inputSchema.required, ["queries"], agent);
        for (const t of list.tools) assert.ok(t.description.startsWith("Example: `" + t.name + "("), `${agent} ${t.name}`);
        first ??= JSON.stringify(view);
        assert.equal(JSON.stringify(view), first, agent + " differs from the first host");
        const bad = await client.request("tools/call", { name: "ctx_search", arguments: {} });
        assert.equal(bad.isError, true, agent);
        assert.ok(oneLine(bad.content[0].text), bad.content[0].text);
      } finally {
        await client.close();
      }
    }
  });
});
