// D-SEC-TOOL-RULES-1 (M1): an own ctx_* call that hits one of the user's ask rules runs only after the host asked the user
// about it. The hook, which returns "ask" for that call, leaves a grant named by the host's call id; the tool takes it
// (one use) when the same call reaches it. A call with no grant (no hook ran, another call id, a second run) is refused.
// node:fs through getBuiltinModule: this module is in the PreToolUse graph (D-CI-PERF-7).
const { mkdirSync, readdirSync, rmSync, statSync, unlinkSync, writeFileSync, readFileSync } = process.getBuiltinModule("node:fs") as typeof import("node:fs");
import { join } from "node:path";
import { ASK_GRANTS_DIR, ASK_GRANT_TTL_MS } from "../contracts/constants.ts";
import { sha256Hex } from "../project/sha256.ts";

/** run.mjs has no call id: its grant is named by this key and the command it runs (D-SEC-SHELL-1, M5). */
export const RUN_GRANT_KEY = "run.mjs\u0000";

function grantFile(projectDir: string, callId: string): string {
  return join(projectDir, ASK_GRANTS_DIR, sha256Hex(callId));
}

/** The hook asks the user about this call: leave its grant (the tool name), and drop grants older than the TTL. Never throws. */
export function writeAskGrant(projectDir: string, callId: string, tool: string, now: number = Date.now()): void {
  try {
    const dir = join(projectDir, ASK_GRANTS_DIR);
    mkdirSync(dir, { recursive: true });
    for (const name of readdirSync(dir)) {
      const f = join(dir, name);
      const st = statSync(f, { throwIfNoEntry: false });
      if (st !== undefined && now - st.mtimeMs > ASK_GRANT_TTL_MS) rmSync(f, { force: true });
    }
    writeFileSync(grantFile(projectDir, callId), tool);
  } catch {
    // no grant: the tool refuses the call and says why (fail closed)
  }
}

/** The tool takes the grant of this call for `tool`, once: true when the hook asked about it within the TTL. Never throws. */
export function takeAskGrant(projectDir: string, callId: string | undefined, tool: string, now: number = Date.now()): boolean {
  if (callId === undefined || callId === "") return false;
  const f = grantFile(projectDir, callId);
  try {
    const st = statSync(f, { throwIfNoEntry: false });
    if (st === undefined) return false;
    const named = readFileSync(f, "utf8");
    unlinkSync(f); // one use: a second call with the same id finds none
    return named === tool && now - st.mtimeMs <= ASK_GRANT_TTL_MS;
  } catch {
    return false;
  }
}
