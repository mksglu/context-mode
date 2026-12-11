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
const HOME_ENV = "QWEN_HOME";
const DARWIN_SYSTEM = "/Library/Application Support/QwenCode/settings.json";
const WIN_SYSTEM = "C:\\ProgramData\\qwen-code\\settings.json";
const LINUX_SYSTEM = "/etc/qwen-code/settings.json";

/** The settings files qwen reads, as qwen resolves them (getSystemSettingsPath, getGlobalQwenDirLite, <cwd>/.qwen). */
function settingsFiles(env: Record<string, string | undefined>, home: string, cwd: string, platform: NodeJS.Platform): string[] {
  const sys = env[SYSTEM_ENV] || (platform === "darwin" ? DARWIN_SYSTEM : platform === "win32" ? WIN_SYSTEM : LINUX_SYSTEM);
  return [sys, path.join(qwenUserDir(env, home), SETTINGS), path.join(cwd, ".qwen", SETTINGS)];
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

/** One line naming the first qwen settings file that turns every hook off; undefined when none does. A file qwen cannot parse
 *  is qwen's own error, not ours. */
export function qwenHooksOff(env: Record<string, string | undefined>, home: string, cwd: string = process.cwd(), platform: NodeJS.Platform = process.platform): string | undefined {
  for (const file of settingsFiles(env, home, cwd, platform)) {
    if (!existsSync(file)) continue;
    let value: unknown;
    try { value = hostConfigValueAt(parseHostConfig("qwen", file, hostText(readFileSync(file, "utf8")), "jsonc"), [KEY]); } catch { continue; }
    if (value === true) return `qwen runs no hook: "${KEY}" is true in ${file}; set it to false`;
  }
  return undefined;
}
