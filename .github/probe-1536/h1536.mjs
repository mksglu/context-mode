// #1536 repro harness: time UserPromptSubmit hook (first stdout byte and exit) under scenarios.
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const [, , entry, scenario, nArg] = process.argv;
const N = Number(nArg ?? 20);
const root = realpathSync.native(mkdtempSync(join(process.env.TMPROOT ?? "/private/tmp/r140-hook-home", "s-")));
const home = join(root, "home"), repo = join(root, "repo");
mkdirSync(home, { recursive: true }); mkdirSync(repo, { recursive: true });
execFileSync("git", ["init", "-q", repo]);
const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, CLAUDE_PROJECT_DIR: repo };
const sid = "s-1536";
function hookSync(payload) {
  const input = JSON.stringify({ cwd: repo, transcript_path: join(home, "t.jsonl"), permission_mode: "default", ...payload });
  const r = spawnSync(process.execPath, [entry, "--agent", "claude-code"], { input, cwd: repo, env, encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout;
}
function hookTimed(payload) {
  return new Promise((res) => {
    const input = JSON.stringify({ cwd: repo, transcript_path: join(home, "t.jsonl"), permission_mode: "default", ...payload });
    const t0 = performance.now(); let first = -1; let out = "";
    const c = spawn(process.execPath, [entry, "--agent", "claude-code"], { cwd: repo, env });
    c.stdout.on("data", (d) => { if (first < 0) first = performance.now() - t0; out += d; });
    c.stderr.on("data", () => {});
    c.on("close", () => res({ first, exit: performance.now() - t0, out }));
    c.stdin.end(input);
  });
}
hookSync({ session_id: "boot", hook_event_name: "SessionStart", source: "startup" });
const base = join(home, ".context-mode", "projects");
const projectDir = join(base, readdirSync(base)[0]);
const dbPath = join(projectDir, "context.db");
const words = "build test deploy cache router config schema index query table parser token stream socket client server worker queue retry logger".split(" ");
const fill = (db, s, n, from) => {
  const ins = db.prepare("INSERT INTO events(session_id, worktree, agent, kind, tool, key, path, ok, body, turn, created_at, accessed_at) VALUES (?, ?, 'claude-code', ?, ?, ?, NULL, ?, ?, ?, 1, 1)");
  db.exec("BEGIN");
  for (let i = from; i < from + n; i++) {
    const text = [0, 3, 7, 11].map((k) => words[(i * 5 + k * 3 + s.length) % words.length]).join(" ");
    if (i % 3 === 0) ins.run(s, repo, "prompt", null, null, 1, "please " + text, 1 + i);
    else ins.run(s, repo, "cmd", "Bash", "Bash: npm run " + words[i % words.length], i % 5 === 0 ? 0 : 1, text + (i % 4 === 0 ? " " + "x".repeat(6000) : ""), 1 + i);
  }
  db.exec("COMMIT");
};
let db = new DatabaseSync(dbPath);
fill(db, sid, 1200, 0); fill(db, "s-prior", 600, 0);
db.prepare("INSERT INTO events(session_id, worktree, agent, kind, tool, key, path, ok, body, turn, created_at, accessed_at) VALUES ('s-prior', ?, 'claude-code', 'cmd', 'Bash', 'Bash: npm run migrate', NULL, 0, ?, 70, 1, 1)").run(repo, "walrusbeam migration failed on shard 7 with a lock timeout");
db.close();
hookSync({ session_id: sid, hook_event_name: "SessionStart", source: "compact" });
db = new DatabaseSync(dbPath); fill(db, sid, 100, 2000); db.close();
const size = statSync(dbPath).size;
const ev = { session_id: sid, hook_event_name: "UserPromptSubmit", prompt: "why did the walrusbeam migration fail on shard 7" };
const probe = hookSync(ev);
console.log("store bytes", size, "recall block:", probe.includes("context_mode_recall"));

const bg = [];
if (scenario === "lock") {
  bg.push(spawn(process.execPath, ["-e", `const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(${JSON.stringify(dbPath)});d.exec('BEGIN IMMEDIATE');d.exec("INSERT INTO meta(key,value) VALUES('x','y') ON CONFLICT(key) DO UPDATE SET value='y'");setTimeout(()=>{},1e9)`], { stdio: "ignore" }));
  process.on("exit", () => { for (const b of bg) b.kill(); });
  await new Promise((r) => setTimeout(r, 800));
}
if (scenario === "busy") {
  // other sessions: servers and hooks writing to the same store all the time
  for (let w = 0; w < 3; w++) {
    bg.push(spawn(process.execPath, ["-e", `const {DatabaseSync}=require('node:sqlite');const d=new DatabaseSync(${JSON.stringify(dbPath)},{timeout:5000});const body='z'.repeat(40000);const tick=()=>{try{d.exec('BEGIN IMMEDIATE');d.prepare("INSERT INTO events(session_id, worktree, agent, kind, tool, key, path, ok, body, turn, created_at, accessed_at) VALUES ('bg${w}', 'w', 'claude-code', 'cmd', 'Bash', 'k', NULL, 1, ?, 1, 1, 1)").run(body);const t=Date.now();while(Date.now()-t<${120 + 0}){}d.exec('COMMIT')}catch(e){try{d.exec('ROLLBACK')}catch{}}setTimeout(tick,30)};tick()`], { stdio: "ignore" }));
  }
  process.on("exit", () => { for (const b of bg) b.kill(); });
  await new Promise((r) => setTimeout(r, 800));
}
const spoolBig = () => {
  const dir = join(projectDir, "pending"); mkdirSync(dir, { recursive: true });
  const files = Number(process.env.SPOOL_FILES ?? 4), lines = Number(process.env.SPOOL_LINES ?? 20000);
  for (let k = 0; k < files; k++) {
    const text = Array.from({ length: lines }, (_, i) => `line ${i} ${words[i % 20]} ${words[(i * 7) % 20]} value=${i * 31}`).join("\n");
    const op = { t: "src", id: null, src: { label: "Bash:big" + k, sessionId: sid, worktree: repo, agent: "claude-code", kind: "content", createdAt: Date.now() }, text, max: Number(process.env.SPOOL_MAX ?? 4096), units: true };
    writeFileSync(join(dir, String(Date.now()).padStart(15, "0") + "-1-" + String(k).padStart(6, "0") + ".json"), JSON.stringify(op));
  }
};
const firsts = [], exits = [];
for (let i = 0; i < N; i++) {
  if (scenario === "spool") spoolBig();
  if (scenario === "par") {
    const rs = await Promise.all(Array.from({ length: 11 }, () => hookTimed({ ...ev, prompt: ev.prompt + " " + i })));
    for (const r of rs) { firsts.push(r.first); exits.push(r.exit); }
    continue;
  }
  if (scenario !== "same" && scenario !== "lock" && scenario !== "busy") { const d = new DatabaseSync(dbPath); d.exec("DELETE FROM meta WHERE key LIKE 'recall%'"); d.close(); }
  const r = await hookTimed({ ...ev, prompt: ev.prompt + " " + i });
  if (i === 0) console.log("first run recall:", r.out.includes("context_mode_recall"));
  firsts.push(r.first); exits.push(r.exit);
}
for (const b of bg) b.kill();
const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
const max = (a) => Math.max(...a);
const wal = existsSync(dbPath + "-wal") ? statSync(dbPath + "-wal").size : 0;
const over = (a, ms) => a.filter((x) => x > ms).length;
console.log(JSON.stringify({ entry: entry.split(/[\\/]/).slice(-3).join("/"), scenario, files: process.env.SPOOL_FILES, lines: process.env.SPOOL_LINES, p90: +[...exits].sort((x, y) => x - y)[Math.floor(exits.length * 0.9)].toFixed(0), over1s: over(exits, 1000), over3s: over(exits, 3000), over5s: over(exits, 5000), n: exits.length, firstMed: +med(firsts).toFixed(0), firstMax: +max(firsts).toFixed(0), exitMed: +med(exits).toFixed(0), exitMax: +max(exits).toFixed(0), wal, spoolLeft: existsSync(join(projectDir, "pending")) ? readdirSync(join(projectDir, "pending")).length : 0 }));
rmSync(root, { recursive: true, force: true });
