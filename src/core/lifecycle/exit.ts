// impl/11 §4. Exit on stdin EOF only; no timer, probe or `ps` call while idle (PRD P5, GP9).
// Parent death closes the stdin pipe on every OS, so it reaches this same `end` path
// (Assumptions A1, A2; DECISIONS-r9 F6: no Job Object, no ppid polling).
import { EXIT_DRAIN_MS, EXIT_SIGKILL_MS, EXIT_SIGTERM_MS } from "../contracts/constants.ts";

const CANCELLED = "notifications/cancelled"; // MCP: the server sends no reply to a cancelled request

/** D-1561-EXIT-DRAIN-1 (#1561): the requests read from stdin that have no reply on stdout yet. A batch client writes its
 *  requests and closes stdin at once; each of them is answered before the exit. */
export interface RequestDrain {
  /** A message read from stdin. */
  read(message: unknown): void;
  /** A message the server wrote to stdout. */
  sent(message: unknown): void;
  /** Calls `done` once no read request waits for its reply, or after EXIT_DRAIN_MS. */
  whenIdle(done: () => void): void;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** #1639 #1640 D-1639-DRAIN-COUNT-1: requests are counted per id (a client may have two in flight under one id), and a
 *  notification (method notifications/...) is never one, id or no id: no reply ever comes for it. */
const NOTIFICATION_PREFIX = "notifications/";

export function requestDrain(): RequestDrain {
  const open = new Map<unknown, number>();
  let pending = 0;
  let waiting: (() => void) | undefined;
  const settle = (id: unknown): void => {
    const n = open.get(id);
    if (n === undefined) return;
    if (n > 1) open.set(id, n - 1);
    else open.delete(id);
    pending -= 1;
    if (waiting !== undefined && pending === 0) waiting();
  };
  return {
    read(m) {
      if (!isObj(m) || typeof m.method !== "string") return;
      if (m.method.startsWith(NOTIFICATION_PREFIX)) {
        if (m.method === CANCELLED && isObj(m.params)) settle(m.params.requestId);
        return;
      }
      if (!("id" in m)) return;
      open.set(m.id, (open.get(m.id) ?? 0) + 1);
      pending += 1;
    },
    sent(m) {
      if (isObj(m) && !("method" in m) && "id" in m) settle(m.id);
    },
    whenIdle(done) {
      if (pending === 0) return done();
      let fired = false;
      const once = (): void => {
        if (fired) return;
        fired = true;
        waiting = undefined;
        clearTimeout(timer);
        done();
      };
      waiting = once;
      const timer = setTimeout(once, EXIT_DRAIN_MS); // only after stdin EOF, never while idle
    },
  };
}

export function installExitGuard(opts: { onShutdown: () => void; isTTY: boolean; drain?: RequestDrain }): void {
  // §4 step 1: TTY gate (#534, #236). A terminal run never exits on idle.
  if (opts.isTTY) return;

  // §4 steps 2-5: one `end` listener; timers start only after EOF and never hold the loop.
  process.stdin.once("end", () => {
    const sigkillTimer = setTimeout(() => {
      process.kill(process.pid, "SIGKILL");
    }, EXIT_SIGKILL_MS);
    sigkillTimer.unref();
    const stop = (): void => {
      opts.onShutdown();
      const sigtermTimer = setTimeout(() => {
        // §4 step 4: the default SIGTERM handler should have exited by now; this module does not re-send it.
        console.error("context-mode: still running " + EXIT_SIGTERM_MS + " ms after SIGTERM");
      }, EXIT_SIGTERM_MS);
      sigtermTimer.unref();
      process.once("exit", () => {
        clearTimeout(sigtermTimer);
        clearTimeout(sigkillTimer);
      });
      process.kill(process.pid, "SIGTERM");
    };
    if (opts.drain === undefined) return stop();
    // D-1561-EXIT-DRAIN-1: the replies first; an empty write calls back once the writes before it left the process
    // (a pipe is async on Windows and macOS), so SIGTERM never cuts a reply.
    opts.drain.whenIdle(() => {
      if (process.stdout.writable) process.stdout.write("", () => stop());
      else stop();
    });
  });
}
