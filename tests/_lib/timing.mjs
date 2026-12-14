// Wall-clock measures for the timing tests, and the record of setup verifies that share one event loop.
// One copy for every area file (docs/architecture/TEST-LAYOUT.md). A CI runner adds load bursts: CPU preemption, GC, a
// sibling test block that runs sync work on the same loop. A burst only adds time to the calls it lands on.

/** Busy-waits `ms` on this thread: a call that costs a known time, or a load burst. */
export function spin(ms) {
  const end = performance.now() + ms;
  while (performance.now() < end);
}

/** Wall ms of `fn` (sync, or async: its awaits count) and the value it gave. */
export async function quietMs(fn) {
  const t0 = performance.now();
  const r = fn();
  const value = r instanceof Promise ? await r : r;
  return { ms: performance.now() - t0, value };
}

/** Wall ms of the sync calls `a` and `b`, `n` calls each, for a ratio of the two: the median of each series. */
export function pairMs(a, b, n) {
  const median = (f) => {
    const t = [];
    for (let i = 0; i < n; i++) { const s = performance.now(); f(); t.push(performance.now() - s); }
    return t.sort((x, y) => x - y)[n >> 1];
  };
  const ma = median(a);
  return { a: ma, b: median(b) };
}

/** Counts the calls of the wrapped async functions that are in flight at the same time. */
export function inFlight() {
  let now = 0;
  let most = 0;
  const wrap = (fn) => async (...args) => {
    most = Math.max(most, ++now);
    try { return await fn(...args); } finally { now--; }
  };
  return { wrap, get most() { return most; } };
}
