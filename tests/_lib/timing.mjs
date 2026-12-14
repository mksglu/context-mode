// Wall-clock measures for the timing tests, and the record of setup verifies that share one event loop.
// One copy for every area file (docs/architecture/TEST-LAYOUT.md). A CI runner adds load bursts: CPU preemption, GC, a
// sibling test block that runs sync work on the same loop. A burst only adds time to the calls it lands on.

/** Busy-waits `ms` on this thread: a call that costs a known time, or a load burst. */
export function spin(ms) {
  const end = performance.now() + ms;
  while (performance.now() < end);
}

/**
 * Wall ms of `fn` (sync, or async: its awaits count): the lowest of 3 calls, and the value of the first call. A burst adds
 * time only to the calls it lands on; a slower product is slower on every call, so its lowest call is slower too.
 */
export async function quietMs(fn) {
  let ms = Infinity;
  let value;
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    const r = fn();
    const v = r instanceof Promise ? await r : r;
    ms = Math.min(ms, performance.now() - t0);
    if (i === 0) value = v;
  }
  return { ms, value };
}

/**
 * Wall ms of the sync calls `a` and `b`, `n` calls each, for a ratio of the two. The calls alternate (a, b, a, b, ...), so a
 * burst over a few calls in a row lands on both series, and each series gives its lowest call: a call no burst hit. A
 * slower product is slower on every call, so its lowest call is slower too.
 */
export function pairMs(a, b, n) {
  let ma = Infinity;
  let mb = Infinity;
  for (let i = 0; i < n; i++) {
    let s = performance.now();
    a();
    ma = Math.min(ma, performance.now() - s);
    s = performance.now();
    b();
    mb = Math.min(mb, performance.now() - s);
  }
  return { a: ma, b: mb };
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
