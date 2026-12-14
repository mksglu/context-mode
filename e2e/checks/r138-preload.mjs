// [DEBUG-r138] TEMPORARY preload (lane/r138-tf5 only, removed before the fix commit). Loaded with NODE_OPTIONS --import
// in the server. Records every node:sqlite exec / statement run / close and every fs.fsyncSync with wall start time (ms,
// sub-ms), duration, SQL, db file and the first bundle frames of the stack (which handler). Buffered in memory; written
// once at stdin 'end' (prepended listener) so the probe adds no I/O to the timed writes. Ops after EOF append at once.
import fs from "node:fs";
import { DatabaseSync, StatementSync } from "node:sqlite";
const LOG = process.env.R138_LOG;
const now = () => performance.timeOrigin + performance.now();
const buf = [];
let eofSeen = false;
const rawAppend = fs.appendFileSync;
const put = (o) => {
  if (!eofSeen) { buf.push(o); return; }
  try { rawAppend(LOG, JSON.stringify(o) + "\n"); } catch {}
};
const frames = () => {
  const s = new Error().stack.split("\n").slice(3);
  return s.filter((l) => !l.includes("r138-preload") && !l.includes("node:")).slice(0, 7)
    .map((l) => l.trim().replace(/^at /, "").replace(/\(file:.*?([^/\\]+\.mjs):(\d+):\d+\)/, "$1:$2")).join(" < ");
};
const loc = new WeakMap();
const wrap = (name, fn, label) => function (...a) {
  const s = now();
  try { return fn.apply(this, a); } finally {
    const d = now() - s;
    put({ ev: "op", op: name, s: Math.round(s * 10) / 10, d: Math.round(d * 10) / 10, what: String(label?.(this, a) ?? "").slice(0, 90), at: frames() });
  }
};
const P = DatabaseSync.prototype;
P.exec = wrap("exec", P.exec, (_, a) => a[0]);
P.close = wrap("close", P.close, (db) => { try { return db.location?.() ?? ""; } catch { return ""; } });
const S = StatementSync.prototype;
S.run = wrap("run", S.run, (st) => st.sourceSQL);
fs.fsyncSync = wrap("fsync", fs.fsyncSync);
fs.fdatasyncSync = wrap("fdatasync", fs.fdatasyncSync);
import cp from "node:child_process";
cp.spawnSync = wrap("spawnSync", cp.spawnSync, (_, a) => String(a[0]) + " " + (a[1] ?? []).join(" "));
cp.execFileSync = wrap("execFileSync", cp.execFileSync, (_, a) => String(a[0]));
// Loop-block detector: a 20 ms unref'd tick; a gap >= 100 ms is a block on the main thread (any cause).
let last = now();
setInterval(() => { const t = now(); if (t - last >= 100) put({ ev: "op", op: "loopgap", s: Math.round(last * 10) / 10, d: Math.round((t - last) * 10) / 10, what: "", at: "" }); last = t; }, 20).unref();
(await import("node:module")).syncBuiltinESMExports(); // named ESM imports of fs / child_process see the wrappers
put({ ev: "boot", pid: process.pid, t: now() });
process.stdin.prependOnceListener("end", () => {
  const t = now();
  try { rawAppend(LOG, buf.map((o) => JSON.stringify(o)).join("\n") + "\n" + JSON.stringify({ ev: "eof", t }) + "\n"); } catch {}
  eofSeen = true;
});
const kill = process.kill;
process.kill = function (pid, sig) {
  if (pid === process.pid) put({ ev: "selfkill", sig, t: now() });
  return kill.call(process, pid, sig);
};
