#!/usr/bin/env node
// [DEBUG-r138] TEMPORARY probe (lane/r138-tf5 only, removed before the fix commit). Not a gate.
// Runs the T-F5 close path (windows-grandchild-kill.mjs: initialize, ctx_execute with a grandchild, cancel, wait
// KILL_GRACE_MS, client stdin.end) in a loop. The preload r138-preload.mjs records every SQLite op and fsync in the
// server. Per run: close-to-exit ms, and the op in flight when the client ended stdin (SQL, stack, how long it held).
// argv: --runs N --iostress K (K fsync burners) --cap MS --grace MS
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const arg = (k, d) => { const i = process.argv.indexOf(k); return i < 0 ? d : process.argv[i + 1]; };
const RUNS = Number(arg("--runs", "20"));
const IOSTRESS = Number(arg("--iostress", "0"));
const CAP = Number(arg("--cap", "15000"));
const GRACE = Number(arg("--grace", "1000"));
const CPU = Number(arg("--cpu", "0"));
const burners = [];
for (let b = 0; b < CPU; b++) burners.push(spawn(process.execPath, ["-e", "for(;;){}"], { stdio: "ignore" }));
const io = "const fs=require('fs'),p=require('path').join(require('os').tmpdir(),'r138-io-'+process.pid);const b=Buffer.alloc(8<<20,1);for(;;){const fd=fs.openSync(p,'w');fs.writeSync(fd,b);fs.fsyncSync(fd);fs.closeSync(fd);}";
for (let b = 0; b < IOSTRESS; b++) burners.push(spawn(process.execPath, ["-e", io], { stdio: "ignore" }));
process.on("exit", () => { for (const b of burners) try { b.kill("SIGKILL"); } catch {} });
const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SERVER = path.resolve(arg("--server", path.join(REPO_ROOT, "release-out", "server.mjs")));
const preload = pathToFileURL(path.join(REPO_ROOT, "e2e", "checks", "r138-preload.mjs")).href;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => performance.timeOrigin + performance.now();
const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "cm-r138-")));
const PROJECT = path.join(scratch, "proj");
spawnSync("git", ["init", "-q", PROJECT], { shell: false });
const HOME = path.join(scratch, "home");
const alive = (pid) => process.platform !== "win32" ? false :
  String(spawnSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { encoding: "utf8", shell: false }).stdout).includes(`"${pid}"`);

const rows = [];
const where = {};
for (let i = 0; i < RUNS; i++) {
  const log = path.join(scratch, `r${i}.jsonl`);
  writeFileSync(log, "");
  const env = { ...process.env, HOME, USERPROFILE: HOME, CLAUDE_PROJECT_DIR: PROJECT, R138_LOG: log,
    NODE_OPTIONS: `--import=${preload}` };
  const child = spawn(process.execPath, [SERVER], { stdio: ["pipe", "pipe", "pipe"], env });
  let exitAt = 0, stderr = "", out = "";
  const exitP = new Promise((res) => child.once("exit", () => { exitAt = now(); res(); }));
  const waiters = new Map();
  child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
  child.stderr.on("data", (c) => { stderr += c; });
  child.stdout.on("data", (c) => {
    out += c; let k;
    while ((k = out.indexOf("\n")) >= 0) { const line = out.slice(0, k); out = out.slice(k + 1);
      try { const m = JSON.parse(line); if (m.id !== undefined && waiters.has(m.id)) { waiters.get(m.id)(m); waiters.delete(m.id); } } catch {} }
  });
  let id = 1;
  const send = (o) => child.stdin.write(JSON.stringify(o) + "\n");
  const req = (method, params) => new Promise((res) => { const n = id++; waiters.set(n, res); send({ jsonrpc: "2.0", id: n, method, params }); });
  await req("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "e2e", version: "0.0.0" } });
  const pidFile = path.join(PROJECT, `g${i}.pid`);
  const code = "const { spawn } = require('node:child_process');" +
    "const g = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', shell: false });" +
    "require('node:fs').writeFileSync(" + JSON.stringify(pidFile) + ", String(g.pid));" + "setInterval(() => {}, 1000);";
  req("tools/call", { name: "ctx_execute", arguments: { language: "javascript", code } });
  const s0 = Date.now();
  while ((!existsSync(pidFile) || readFileSync(pidFile, "utf8") === "") && Date.now() - s0 < 15000) await sleep(50);
  const cancelAt = now();
  send({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 2 } });
  await sleep(GRACE);
  const gpid = Number(readFileSync(pidFile, "utf8"));
  alive(gpid);
  const endAt = now();
  child.stdin.end();
  const t = await Promise.race([exitP.then(() => "exit"), sleep(CAP).then(() => "cap")]);
  if (t === "cap") child.kill("SIGKILL");
  await sleep(20);
  const ev = readFileSync(log, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const eof = ev.find((e) => e.ev === "eof");
  const ops = ev.filter((e) => e.ev === "op");
  const inflight = ops.filter((o) => o.s <= endAt && o.s + o.d >= endAt);
  const after = ops.filter((o) => o.s > endAt);
  const r1 = (x) => Math.round(x);
  const row = { run: i + 1, closeToExit: t === "cap" ? null : r1(exitAt - endAt), endToEof: eof ? r1(eof.t - endAt) : null,
    sinceCancel: r1(endAt - cancelAt),
    inflight: inflight.map((o) => ({ op: o.op, what: o.what, d: o.d, heldAfterEnd: r1(o.s + o.d - endAt), at: o.at })),
    afterEnd: after.length, writesAfterCancel: ops.filter((o) => o.s >= cancelAt && o.s <= endAt).map((o) => `${o.op}:${o.what.slice(0, 40)}:${o.d}`) };
  for (const o of inflight) { const k = `${o.op} ${o.what.slice(0, 50)} @ ${o.at.split(" < ").slice(0, 3).join(" < ")}`; where[k] = (where[k] ?? 0) + 1; }
  if (process.env.R138_ALL === "1") row.timeline = ops.filter((o) => o.s >= cancelAt - 5).map((o) => ({ rel: r1(o.s - endAt), op: o.op, what: o.what.slice(0, 40), d: o.d, at: o.at }));
  if (t === "cap" || row.closeToExit > 500) { row.slowOps = ops.filter((o) => o.d >= 50).map((o) => ({ ...o, rel: r1(o.s - endAt) })); row.stderr = stderr.slice(-300); }
  rows.push(row);
  console.error("[DEBUG-r138]", JSON.stringify(row));
}
const q = (p) => { const v = rows.map((r) => r.closeToExit ?? CAP).sort((a, b) => a - b); return v[Math.min(v.length - 1, Math.floor(v.length * p))]; };
console.log("[DEBUG-r138] SUMMARY " + JSON.stringify({ server: SERVER, platform: process.platform, node: process.version, iostress: IOSTRESS, cpu: CPU, runs: RUNS,
  over2000: rows.filter((r) => r.closeToExit === null || r.closeToExit > 2000).length,
  closeToExit: { p50: q(0.5), p90: q(0.9), p99: q(0.99), max: q(1) },
  withInflight: rows.filter((r) => r.inflight.length).length, inflightWhere: where }));
process.exit(0);
