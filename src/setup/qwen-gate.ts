// D-NI-QWEN-GATE-1: qwen 0.26.4 loads an enabled extension's hooks, then runs none of them while "disableAllHooks" is true
// in its system, user or project settings.json (live: the model saw the full 192 KB). Read-only: the user's file is never edited.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { parseHostConfig, hostConfigValueAt } from "../core/ops/host-config.ts";
import { hostText } from "../core/ops/host-text.ts";
import { shellWord } from "./print.ts";

const KEY = "disableAllHooks";
const SETTINGS = "settings.json";
const SYSTEM_ENV = "QWEN_CODE_SYSTEM_SETTINGS_PATH";
const DEFAULTS_ENV = "QWEN_CODE_SYSTEM_DEFAULTS_PATH";
const DEFAULTS_FILE = "system-defaults.json";
const HOME_ENV = "QWEN_HOME";
const DARWIN_SYSTEM = "/Library/Application Support/QwenCode/settings.json";
const WIN_SYSTEM = "C:\\ProgramData\\qwen-code\\settings.json";
const LINUX_SYSTEM = "/etc/qwen-code/settings.json";

type Scope = "defaults" | "user" | "project" | "system";
/** The settings files qwen reads, as qwen resolves them (getSystemDefaultsPath, getSystemSettingsPath, getGlobalQwenDirLite,
 *  <cwd>/.qwen), lowest to highest precedence as Qwen Code 0.30.2 mergeSettings merges them. */
function settingsFiles(env: Record<string, string | undefined>, home: string, cwd: string, platform: NodeJS.Platform): [Scope, string][] {
  const sys = env[SYSTEM_ENV] || (platform === "darwin" ? DARWIN_SYSTEM : platform === "win32" ? WIN_SYSTEM : LINUX_SYSTEM);
  return [["defaults", env[DEFAULTS_ENV] || path.join(path.dirname(sys), DEFAULTS_FILE)], ["user", path.join(qwenUserDir(env, home), SETTINGS)],
    ["project", path.join(cwd, ".qwen", SETTINGS)], ["system", sys]];
}
/** The qwen user dir (getGlobalQwenDirLite): QWEN_HOME, else ~/.qwen; its extensions/ holds one dir per extension. */
export const qwenUserDir = (env: Record<string, string | undefined>, home: string): string => env[HOME_ENV] || path.join(home, ".qwen");

const MANIFEST = "qwen-extension.json";
/** #1467 D-1467-QWEN-LINK-GONE-1: `qwen extensions link <dir>` writes <qwen dir>/extensions/<name>/.qwen-extension-install.json
 *  { source: <dir>, type: "link" }. When <dir> no longer holds qwen-extension.json (an npm global dir of an old Node version),
 *  Qwen Code 0.21.15..0.29.6 list no extension, refuse a new link ('Extension "<name>" is installed.') and refuse the
 *  uninstall ("Extension not found."). With the manifest back at <dir>, `qwen extensions uninstall <name>` clears the link.
 *  Returns the install file, the gone source and those steps; undefined when the link is whole or absent. */
export function qwenLinkGone(env: Record<string, string | undefined>, home: string, name: string, pkgDir: string): { file: string; source: string; fix: string } | undefined {
  const file = path.join(qwenUserDir(env, home), "extensions", name, ".qwen-extension-install.json");
  let doc: unknown;
  try { doc = JSON.parse(readFileSync(file, "utf8")); } catch { return undefined; }
  const source = typeof doc === "object" && doc !== null && (doc as { type?: unknown }).type === "link" ? (doc as { source?: unknown }).source : undefined;
  if (typeof source !== "string" || existsSync(path.join(source, MANIFEST))) return undefined;
  const fix = `mkdir -p ${shellWord(source)} && cp ${shellWord(path.join(pkgDir, MANIFEST))} ${shellWord(path.join(source, MANIFEST))} && qwen extensions uninstall ${name} && context-mode setup`;
  return { file, source, fix };
}

/** #1546 D-1546-QWEN-FIRST-GATE-1: `qwen hooks enable --all [--scope workspace]` sets the key to false in the user or
 *  workspace file from Qwen Code 0.30.0 on; 0.29.x has no `hooks` command. */
const NATIVE_FIX: Partial<Record<Scope, string>> = { user: "qwen hooks enable --all", project: "qwen hooks enable --all --scope workspace" };
function hasHooksCommand(version: string | undefined): boolean {
  const [major, minor] = (version ?? "").split(".").map((p) => Number.parseInt(p, 10));
  return Number.isInteger(major) && Number.isInteger(minor) && (major > 0 || minor >= 30);
}

/** The qwen settings file whose "disableAllHooks" wins the merge (the last scope that sets a boolean) when it is true: one
 *  line that names it, and the fix (Qwen's own command for the user or workspace file from 0.30.0 on, else the setting in
 *  that file). undefined when hooks run. A file qwen cannot parse is qwen's own error, not ours. */
export function qwenHooksGate(env: Record<string, string | undefined>, home: string, cwd: string, version: string | undefined,
  platform: NodeJS.Platform = process.platform): { detail: string; fix: string } | undefined {
  let won: { scope: Scope; file: string; value: boolean } | undefined;
  for (const [scope, file] of settingsFiles(env, home, cwd, platform)) {
    if (!existsSync(file)) continue;
    let value: unknown;
    try { value = hostConfigValueAt(parseHostConfig("qwen", file, hostText(readFileSync(file, "utf8")), "jsonc"), [KEY]); } catch { continue; }
    if (typeof value === "boolean") won = { scope, file, value };
  }
  if (!won?.value) return undefined;
  const native = hasHooksCommand(version) ? NATIVE_FIX[won.scope] : undefined;
  const fix = native ?? `set "${KEY}" to false in ${won.file}`;
  return { detail: `qwen runs no hook: "${KEY}" is true in ${won.file}; ${native ? `run ${native}` : "set it to false"}`, fix };
}

/** qwenHooksGate's line for a qwen whose version is not known. */
export function qwenHooksOff(env: Record<string, string | undefined>, home: string, cwd: string = process.cwd(), platform: NodeJS.Platform = process.platform): string | undefined {
  return qwenHooksGate(env, home, cwd, undefined, platform)?.detail;
}
