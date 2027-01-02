// The reading of the D3 hook overhead gate (e2e/checks/setup-hook-overhead.mjs) from its raw start times, in ms.
// D-CI-D3-PACE-1: the hook's overhead is its code times the pace of the runner. Over 44 Windows node 24 jobs the reading
// followed the start time of bare Node (correlation 0.92), so a slow runner failed the same hook and a fast one passed a
// slower hook. Each round therefore also starts a fixed reference script of the hook's size and kind. What that script costs
// on the runner, against what it costs at the leg's usual pace, is the runner's share of the reading, and it is divided out.
export const BATCH = 40;
export const BATCHES = 5;

/** ms the reference script costs over bare Node at the pace the leg's bound is for. A leg that is not here is read as measured. */
export const PACE_MS = { "win32 24": 15 };

export function p95(xs) {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)];
}

export function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1];
}

/** The overhead p95 of each batch: hook wall p95 minus bare Node wall p95, each in `unit(ms)`. */
export function batchesOf({ hook, bare }, unit = (ms) => ms) {
  const out = [];
  for (let i = 0; i < hook.length; i += BATCH) out.push(unit(p95(hook.slice(i, i + BATCH))) - unit(p95(bare.slice(i, i + BATCH))));
  return out;
}

// One bad batch of five does not move it.
const middle = (xs) => median(Array.from({ length: Math.ceil(xs.length / BATCH) }, (_, i) => median(xs.slice(i * BATCH, (i + 1) * BATCH))));

/**
 * The gate value. Load only adds time, so the lowest batch p95 is the one no burst hit; a slow call in ten is in every batch.
 * On a leg with a pace also the median overhead, which has the least noise: the larger of the two counts.
 */
export function overheadOf({ bare, ref, hook }, leg) {
  const paceMs = PACE_MS[leg];
  if (paceMs === undefined) return Math.min(...batchesOf({ hook, bare }, Math.round)); // whole ms, as its bound was set
  const lowest = Math.min(...batchesOf({ hook, bare }));
  return (Math.max(middle(hook) - middle(bare), lowest) * paceMs) / (middle(ref) - middle(bare));
}

/** The reference script: what a hook start does (parse, compile, load built-ins, read stdin, print one JSON line) and no
 *  product code. PACE_MS is measured with this text, so a change to it needs new numbers. */
export function referenceScript() {
  const fns = [];
  for (let i = 0; i < 1500; i++) fns.push(`function f${i}(a,b){let s="";for(const c of String(a)){if(c==="${i % 10}")s+=b;else s+=c}return{v:s,n:${i},o:[a,b,"text of entry ${i}"]}}`);
  const table = Array.from({ length: 200 }, (_, i) => "f" + i * 7).join(",");
  return `const fs=process.getBuiltinModule("node:fs");import{basename}from"node:path";import{homedir}from"node:os";\n${fns.join("\n")}\nconst t=[${table}];let n=0;for(const f of t)n+=f(n,"x").n;const i=JSON.parse(fs.readFileSync(0,"utf8"));fs.realpathSync(i.cwd);process.stdout.write(JSON.stringify({n,b:basename(i.cwd),h:homedir()}));\n`;
}
