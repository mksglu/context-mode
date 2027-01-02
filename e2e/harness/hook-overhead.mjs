// The reading of the D3 hook overhead gate (e2e/checks/setup-hook-overhead.mjs) from its raw start times, in ms.
export const BATCH = 40;
export const BATCHES = 5;

export function p95(xs) {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)];
}

export function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1];
}

/** The overhead p95 of each batch: hook wall p95 minus bare Node wall p95. */
export function batchesOf({ hook, bare }) {
  const out = [];
  for (let i = 0; i < hook.length; i += BATCH) out.push(p95(hook.slice(i, i + BATCH)) - p95(bare.slice(i, i + BATCH)));
  return out;
}

export function overheadOf(samples) {
  return Math.min(...batchesOf(samples));
}
