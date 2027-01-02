// impl/10 §10; DEVIATIONS D-M5-A1-1. Pi is in-process (ADR-0001 §3): the plugin entry calls handleHook with a raw
// object whose `type` is the call-site event name (`pi.on(<type>, ...)`), plus the handler argument fields.
// decode/encode exist so handleHook stays one code path for every agent (ADR-0001 Decision 3).
import { JOB_RUNNING_LINE, OUTPUT_INCOMPLETE_LINE, PI_ROLE, SHELL_TOOL } from "../core/contracts/constants.ts";
import type { CanonicalEventName, CanonicalHookEvent, Decision, FilePart, HookOutput, RunStatus, ToolResultInfo } from "../core/contracts/types.ts";

export const TOOL_NAME_PREFIX = ""; // impl/10 §1.3: Pi registers ctx_* under their bare names

type Source = NonNullable<CanonicalHookEvent["source"]>;
interface EventRow { event: CanonicalEventName; source?: Source }

// Call-site name -> canonical event (impl/10 §1.4, §10 SessionStart.source row).
const PI_EVENTS: Readonly<Record<string, EventRow>> = {
  session_start: { event: "SessionStart", source: "startup" },
  session_compact: { event: "SessionStart", source: "compact" },
  input: { event: "UserPromptSubmit" },
  tool_call: { event: "PreToolUse" },
  tool_result: { event: "PostToolUse" },
};


/** Pi's encoded output: the native HookOutput plus the custom-role message the entry injects (#1263, #1180). */
export interface PiHookOutput extends HookOutput {
  role: typeof PI_ROLE;
  content: string;
  timestamp: number;
}

// pi 1.4.0 built-in tool names -> canonical names (D-HA-PI-NAMES-1, dist/core/tools name: "bash" / "read").
// D-R38-PI-EDIT-1 (host audit pi-6): "edit" / "write" map to Edit / Write, so their tool_result is journaled as an edit.
const NATIVE_TO_CANONICAL: Readonly<Record<string, string>> = { bash: "Bash", read: "Read", edit: "Edit", write: "Write", skill: "Skill" }; // D-1450-PI-SKILL-1

function record(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function readResult(p: Record<string, unknown>): ToolResultInfo {
  const text = p.content === undefined ? "" : typeof p.content === "string" ? p.content : JSON.stringify(p.content);
  const info: ToolResultInfo = { isError: p.isError === true, bytes: Buffer.byteLength(text), text };
  if (typeof p.exitCode === "number") info.exitCode = p.exitCode;
  if (p.keep === true) info.keep = true; // D-R54-PI-META-1 (#1352): an excludeTools name stays as the host made it
  return info;
}

/** ADR-0026 (D-OMP-FIRE-1): OMP sends the Pi payload; the event names the agent omp, so its rows say omp. */
export function decodeOmp(raw: unknown): CanonicalHookEvent {
  const ev: CanonicalHookEvent = { ...decode(raw), agent: "omp" };
  if (ev.result !== undefined && ev.tool?.canonicalName === SHELL_TOOL) {
    const status = ompBashStatus((raw as Record<string, unknown>).details);
    if (status !== undefined) ev.result.status = status;
  }
  if (ev.result !== undefined && ev.tool?.canonicalName === NATIVE_TO_CANONICAL.read) {
    const part = ompReadPart((raw as Record<string, unknown>).details);
    if (part !== undefined) ev.result.part = part;
  }
  return ev;
}

// #1684 D-1684-OMP-READ-PART-1: OMP cut a long read itself (omp v19.9.1 tools/read.ts sets details.truncation with the
// line counts, and output-meta.ts details.meta.truncation with the shown range; the text then ends with "[Showing lines
// 1-440 of 880. Use :441- to continue]"). The stored text is the whole reply, not the whole file, and the replace may cut
// that notice, so the read's pointer names the part. Read from the fields, not from the notice text: the record under
// details.meta or details that holds totalLines and outputLines, meta first (it holds the range). A part counts only when
// it is fewer lines than the file.
function ompReadPart(details: unknown): FilePart | undefined {
  const d = record(details);
  const cuts = [...Object.values(record(d.meta)), ...Object.values(d)].map(record)
    .filter((v) => num(v.totalLines) !== undefined && num(v.outputLines) !== undefined);
  const first = cuts[0];
  if (first === undefined) return undefined;
  const total = num(first.totalLines) as number;
  const shown = num(first.outputLines) as number;
  if (shown >= total) return undefined;
  const range = record(cuts.map((v) => v.shownRange).find((r) => r !== undefined));
  const [start, end] = [num(range.start), num(range.end)];
  return { total, shown, ...(start !== undefined && end !== undefined ? { start, end } : {}) };
}

function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : undefined;
}

/** D-1661-OMP-STATUS-1 (#1661): the state OMP's bash keeps in `details` (BashToolDetails, omp v19.8.14 tools/bash.ts:1461-1477
 *  and 1596-1598). The model gets the text only, and a replace may cut OMP's notice in it. The state comes from the fields;
 *  `seen` is how OMP 19 and OMP 18 word it (tools/details/bash.ts formatBackgroundNotice, formatOutputIncompleteNotice). */
function ompBashStatus(details: unknown): RunStatus | undefined {
  const d = record(details);
  const job = record(d.async);
  if (job.state === "running" && typeof job.jobId === "string" && job.jobId !== "") {
    return { line: JOB_RUNNING_LINE(job.jobId), seen: ["ackgrounded as " + job.jobId, "ackgrounded as job " + job.jobId] };
  }
  return d.outputIncomplete === true ? { line: OUTPUT_INCOMPLETE_LINE, seen: [OUTPUT_INCOMPLETE_LINE] } : undefined;
}

export function decode(raw: unknown): CanonicalHookEvent {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("pi: hook payload is not an object");
  const p = raw as Record<string, unknown>;
  const native = typeof p.type === "string" ? p.type : "";
  const row = Object.prototype.hasOwnProperty.call(PI_EVENTS, native) ? PI_EVENTS[native] : undefined;
  if (row === undefined) throw new Error("pi: unknown hook event " + String(p.type));
  // No documented subagent field on Pi: agentId/agentType stay undefined (impl/10 §10).
  const ev: CanonicalHookEvent = { event: row.event, agent: "pi", sessionId: String(p.sessionId ?? ""), cwd: String(p.cwd ?? "") };
  if (row.source !== undefined) ev.source = row.source;
  if (row.event === "UserPromptSubmit" && typeof p.message === "string") ev.prompt = p.message;
  if (row.event === "PreToolUse" || row.event === "PostToolUse") {
    const name = String(p.toolName ?? "");
    ev.tool = { name, canonicalName: Object.hasOwn(NATIVE_TO_CANONICAL, name) ? NATIVE_TO_CANONICAL[name] : name, input: record(p.input) };
    if (typeof p.toolCallId === "string") ev.tool.callId = p.toolCallId;
    // D-1674-PI-NESTED-1 (#1674): Pi 1.12 sets parentToolCallId on a call another tool made (ctx.executeTool, codemode).
    if (typeof p.parentToolCallId === "string" && p.parentToolCallId !== "") ev.tool.parentCallId = p.parentToolCallId;
  }
  if (row.event === "PostToolUse") ev.result = readResult(p);
  if (p.ctxTools === false) ev.ctxTools = false; // D-1558-NO-CTX-TOOLS-1: the entry names a host that refused ROUTE_TOOLS
  if (typeof p.turn === "number") ev.turn = p.turn;
  return ev;
}

// hint: only session text carries it (no tool_call hint field, impl/10 §10). deny: tool_call {block, reason},
// rewrite first, exit 2. replace: the tool_result rewrite (ADR-0016 case C). Never throws: a decision Pi
// cannot express, or none at all, encodes as the empty allow (shared encode step 3).
function stdoutFor(ev: CanonicalHookEvent, d: Decision | undefined): HookOutput {
  switch (d?.kind) {
    case "hint":
      return { stdout: ev.event === "SessionStart" ? d.text : "", exitCode: 0 };
    case "deny":
      if (ev.event !== "PreToolUse") return { stdout: "", exitCode: 0 };
      return { stdout: d.rewritten === undefined ? d.reason : d.rewritten + "\n" + d.reason, exitCode: 2 };
    case "replace":
      return { stdout: ev.event === "PostToolUse" ? d.output : "", exitCode: 0 };
  }
  return { stdout: "", exitCode: 0 };
}

// allow injects nothing: the native empty shape. Every other result carries the custom-role message fields.
export function encode(ev: CanonicalHookEvent, d: Decision, _extra?: string): HookOutput | PiHookOutput {
  const out = stdoutFor(ev, d);
  if (d?.kind === "allow" || d?.kind === "ask") return out; // D-1465-CC-ASK-1: ask rules come from Claude Code settings only
  return { stdout: out.stdout, exitCode: out.exitCode, role: PI_ROLE, content: out.stdout, timestamp: Date.now() };
}

/** impl/10 §10 deny field: the `tool_call` handler return value for an encoded output. */
export function checkPermission(out: HookOutput): { block: true; reason: string } | undefined {
  return out.exitCode === 2 ? { block: true, reason: out.stdout } : undefined;
}
