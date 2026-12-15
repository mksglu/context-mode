// src/core/sandbox/app-alias.ts: is a Microsoft Store app execution alias on PATH a working runtime? (DEVIATIONS D-1543-ALIAS-1)
import { spawnSync } from "node:child_process";
import { lstatSync } from "node:fs";
import path from "node:path";
import { APP_ALIAS_PROBE_TIMEOUT_MS, WIN_APP_ALIAS_DIR } from "../contracts/constants.ts";

const checked = new Map<string, { stamp: string; runs: boolean }>();

/**
 * DEVIATIONS D-1543-ALIAS-1: an app execution alias in %LOCALAPPDATA%\\Microsoft\\WindowsApps fails stat (D-1373-STAT-1)
 * whether it starts an installed python or the Store installer stub. Only a run tells them apart: `<alias> --version`
 * exits 0 for a working alias; the stub exits 9009 and prints the install prompt. The answer is kept per alias file and
 * its lstat (mtime, size), so an install or removal that rewrites the alias runs the check again, and an unchanged
 * alias never runs it twice. A file outside that folder, or one lstat cannot see, is no alias: false, no run.
 */
export function runsAsAlias(full: string, env: NodeJS.ProcessEnv): boolean {
  if (path.basename(path.dirname(full)).toLowerCase() !== WIN_APP_ALIAS_DIR) return false;
  let st;
  try {
    st = lstatSync(full, { throwIfNoEntry: false });
  } catch {
    return false;
  }
  if (st === undefined) return false;
  const key = process.platform === "win32" ? full.toLowerCase() : full;
  const stamp = `${st.mtimeMs}:${st.size}`;
  const seen = checked.get(key);
  if (seen !== undefined && seen.stamp === stamp) return seen.runs;
  const r = spawnSync(full, ["--version"], { env, shell: false, stdio: "ignore", timeout: APP_ALIAS_PROBE_TIMEOUT_MS, windowsHide: true });
  const runs = r.error === undefined && r.status === 0;
  checked.set(key, { stamp, runs });
  return runs;
}
