#!/usr/bin/env node
// e2e/checks/setup-hook-overhead.mjs: the one timing gate for ADR-0019 D3 (hook overhead p95 <= OVERHEAD_P95_MS).
// Overhead = hook wall minus bare `node -e ''` wall, interleaved on the same host and run (D3 rule).
// More samples than the setup verify step: BATCHES batches of BATCH rounds after a warm-up. A round starts bare Node, a fixed
// reference script and the hook of each agent, in turn. The gate value is overheadOf (e2e/harness/hook-overhead.mjs): the
// lowest of the batch p95 values (noise on a shared runner only adds time, and a real overhead over budget fails every batch).
// Functional e2e cases record the overhead and never fail on it (DEVIATIONS D-CI-PERF-1). Black box: spawns release-out/hook.mjs
// only, no src/ import (GS4); the budget is read from src/setup/engine.ts as text (CI scripts may use regex, 00-architecture.md).
// Cold first call (open item 1): before the batches the bundle dir is copied to a fresh temp dir and the first spawn of
// that new file is timed alone (first hook wall minus the median bare wall). macOS (Gatekeeper/XProtect) and Windows
// (Defender) may scan a file on its first run; that cost is per install, not per call, so it is info and never gated.
// D-CI-D3-PACE-1: on a leg with a measured pace (PACE_MS, Windows node 24) the value is the hook's overhead at that pace: what
// the runner's own speed adds or takes is divided out by the reference script. One measurement decides there.
// D-CI-D3-ROUNDS-1: on the other legs, when an agent's value is over the budget, the check waits PAUSE_MS and measures all
// batches once more (LOOKS at most); the lowest batch of both counts. A green build that met a slow runner phase gets a second
// look; a real overhead over the budget is over it in every batch, so it still fails.
// Prints one JSON line: { ok, budgetMs, gateMs, cold: { <id>: { firstWallMs, bareMs, firstOverheadMs } }, bareMs, refMs, agents: { <id>: { overheadMs, medianMs, batches } } }.
// overheadMs is the gate value; bareMs, refMs (the reference script over bare Node), medianMs and batches are as measured.
// Exit 0 pass, 1 fail.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BATCH, BATCHES, batchesOf, median, overheadOf, PACE_MS, referenceScript } from "../harness/hook-overhead.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const BUNDLE = path.join(REPO_ROOT, process.argv.includes("--bundle") ? process.argv[process.argv.indexOf("--bundle") + 1] : "release-out", "hook.mjs");
const ENGINE = path.join(REPO_ROOT, "src", "setup", "engine.ts");
const WARMUP = 5;
const LOOKS = 2;
const PAUSE_MS = 10_000;
// D-CI-D3-ROUNDS-1: the gate bound is the product budget (OVERHEAD_P95_MS) on every runner leg but one. Windows with
// node 24 starts any script slower; its bound is 18 ms, at the pace PACE_MS names (D-CI-D3-PACE-1).
const RUNNER_BOUND_MS = { "win32 24": 18 };
const AGENTS = ["claude-code", "codex"]; // claude-shape decode; the same hook.mjs every command-hook agent spawns

function productBudgetMs() {
  const m = readFileSync(ENGINE, "utf8").match(/export const OVERHEAD_P95_MS = (\d+);/);
  if (!m) throw new Error("setup-hook-overhead: src/setup/engine.ts has no OVERHEAD_P95_MS");
  return Number(m[1]);
}

const round1 = (ms) => Math.round(ms * 10) / 10;

function timed(env, args, input) {
  const t = performance.now();
  const r = spawnSync(process.execPath, args, { env, input, encoding: "utf8", timeout: 10_000 });
  const ms = performance.now() - t;
  if (r.status !== 0) throw new Error(`node ${args[0]} ${args.slice(1).join(" ")} exited ${r.status}: ${`${r.stderr}`.trim()}`);
  return ms;
}

/** Adds BATCHES batches of start times to `walls`: bare Node, the reference script and the hook of each agent, in turn. */
function measure(walls, env, input, ref) {
  for (let i = 0; i < WARMUP + BATCHES * BATCH; i++) {
    const row = { bare: timed(env, ["-e", ""]), ref: timed(env, [ref], input) };
    for (const agent of AGENTS) row[agent] = timed(env, [BUNDLE, "--agent", agent], input);
    if (i >= WARMUP) for (const k in row) walls[k].push(row[k]);
  }
}

/** First spawn of a never-run copy of the bundle, then bare node walls for the baseline. Info only. */
function coldFirstCall(agent, env, input, home) {
  const dir = mkdtempSync(path.join(home, `cold-${agent}-`));
  cpSync(path.dirname(BUNDLE), dir, { recursive: true });
  let t = performance.now();
  const r = spawnSync(process.execPath, [path.join(dir, "hook.mjs"), "--agent", agent], { env, input, encoding: "utf8", timeout: 30_000 });
  const firstWallMs = Math.round(performance.now() - t);
  if (r.status !== 0) throw new Error(`cold hook --agent ${agent} exited ${r.status}: ${`${r.stderr}`.trim()}`);
  const bare = [];
  for (let i = 0; i < 5; i++) { t = performance.now(); spawnSync(process.execPath, ["-e", ""], { env, timeout: 10_000 }); bare.push(performance.now() - t); }
  const bareMs = Math.round(median(bare));
  return { firstWallMs, bareMs, firstOverheadMs: Math.max(0, firstWallMs - bareMs) };
}

function main() {
  if (!existsSync(BUNDLE)) { console.log(JSON.stringify({ ok: false, reason: `${BUNDLE} missing; run node build/build.mjs --out release-out` })); return 1; }
  const productMs = productBudgetMs();
  const leg = process.platform + " " + process.versions.node.split(".")[0];
  const budget = RUNNER_BOUND_MS[leg] ?? productMs;
  const looks = PACE_MS[leg] === undefined ? LOOKS : 1;
  const home = mkdtempSync(path.join(tmpdir(), "cm-hook-overhead-"));
  try {
    const env = { ...process.env, HOME: home, USERPROFILE: home };
    const input = JSON.stringify({ hook_event_name: "PreToolUse", session_id: "setup-hook-overhead", cwd: home, tool_name: "Bash", tool_input: { command: "true" } });
    const ref = path.join(home, "reference.mjs");
    writeFileSync(ref, referenceScript());
    const cold = Object.fromEntries(AGENTS.map((agent) => [agent, coldFirstCall(agent, env, input, home)]));
    const walls = { bare: [], ref: [], ...Object.fromEntries(AGENTS.map((agent) => [agent, []])) };
    const value = (agent) => overheadOf({ bare: walls.bare, ref: walls.ref, hook: walls[agent] }, leg);
    const over = () => AGENTS.filter((agent) => value(agent) > budget);
    measure(walls, env, input, ref);
    for (let look = 1; look < looks && over().length > 0; look++) {
      console.error(`setup-hook-overhead: ${over().map((a) => `${a} ${round1(value(a))} ms`).join(", ")} > ${budget} ms; look ${look + 1} of ${looks} in ${PAUSE_MS / 1000} s`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, PAUSE_MS);
      measure(walls, env, input, ref);
    }
    const ok = over().length === 0;
    const bareMs = median(walls.bare);
    const agents = Object.fromEntries(AGENTS.map((a) => [a, { overheadMs: round1(value(a)), medianMs: round1(median(walls[a]) - bareMs), batches: batchesOf({ hook: walls[a], bare: walls.bare }).map(round1) }]));
    console.log(JSON.stringify({ ok, budgetMs: productMs, gateMs: budget, paceMs: PACE_MS[leg] ?? null, rounds: walls.bare.length, platform: process.platform, node: process.version, bareMs: round1(bareMs), refMs: round1(median(walls.ref) - bareMs), cold, agents }));
    return ok ? 0 : 1;
  } finally { rmSync(home, { recursive: true, force: true }); }
}

process.exitCode = main();
