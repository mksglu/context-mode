// D-NI-GEMINI-GATE-1: conditions under which gemini-cli 0.66.0 has the context-mode extension installed but runs none of
// its hooks (live, temp HOME, fake model; `gemini extensions list` showed the extension enabled in each case):
//   - hooksConfig.enabled=false in the merged settings (system > workspace > user > system defaults), bundle key "hooksConfig.enabled";
//   - our hook command named in hooksConfig.disabled (union of the scopes);
//   - admin.extensions.enabled=false (ExtensionManager loads no extension);
//   - the extension disabled for the workspace scope only (`Enabled (Workspace): false`).
// Doctor and setup only read these files; they never write a user's setting.
// #1539 D-1539-GEMINI-HOOK-KEYS-1: the keys that switch extension hooks on follow the Gemini CLI version (real packages
// from npm, read in their source and run in a temp HOME):
//   - before 0.21.0: no extension hook loader (the update is the fix);
//   - 0.21-0.23: `settings.tools?.enableHooks ?? false`;
//   - 0.24-0.25: `(tools.enableHooks ?? true) && (hooks.enabled ?? false)`;
//   - 0.26-0.27: `(tools.enableHooks ?? true) && (hooksConfig.enabled ?? true)`;
//   - 0.28.0 and later, or a version doctor cannot read: hooksConfig.enabled only.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { parseHostConfig, hostConfigValueAt } from "../core/ops/host-config.ts";
import { geminiDirOf } from "../core/project/config-dir.ts";
import { hostText } from "../core/ops/host-text.ts";
import { AGENT_FLAG, HOOK_BUNDLE } from "./registry.ts";

const GEMINI_DIR = ".gemini";
const SETTINGS_FILE = "settings.json";
const SYSTEM_PATH_ENV = "GEMINI_CLI_SYSTEM_SETTINGS_PATH";
const SYSTEM_DEFAULTS_ENV = "GEMINI_CLI_SYSTEM_DEFAULTS_PATH";
const SYSTEM_DEFAULTS_FILE = "system-defaults.json";
const OWN_AGENT = "gemini";

type Env = Record<string, string | undefined>;
interface Source { file: string; doc: unknown }

function systemSettingsPath(env: Env): string {
  const set = env[SYSTEM_PATH_ENV];
  if (set) return set;
  if (process.platform === "darwin") return "/Library/Application Support/GeminiCli/settings.json";
  if (process.platform === "win32") return "C:\\ProgramData\\gemini-cli\\settings.json";
  return "/etc/gemini-cli/settings.json";
}

/** D-R38-GEMINI-DEFAULTS-1: gemini-cli 0.67.0 getSystemDefaultsPath (chunk-BW65QRZA.js:37799): the env value, else
 *  system-defaults.json next to the system settings file. */
function systemDefaultsPath(env: Env): string {
  const set = env[SYSTEM_DEFAULTS_ENV];
  return set ? set : path.join(path.dirname(systemSettingsPath(env)), SYSTEM_DEFAULTS_FILE);
}

function load(file: string): Source | undefined {
  if (!existsSync(file)) return undefined;
  try { return { file, doc: parseHostConfig(OWN_AGENT, file, hostText(readFileSync(file, "utf8")), "jsonc") }; }
  catch { return undefined; } // an unreadable file is the host's to report; the gate stays silent
}

/** D-R38-GEMINI-HOME-1: the user file sits under $GEMINI_CLI_HOME when it is set, as the host reads it. */
function userSettingsPath(env: Env, home: string): string { return path.join(geminiDirOf(env, home), SETTINGS_FILE); }

/** Lowest to highest precedence, as gemini merges them: system defaults, user, workspace, system. */
function sources(env: Env, home: string, cwd: string): Source[] {
  return [systemDefaultsPath(env), userSettingsPath(env, home), path.join(cwd, GEMINI_DIR, SETTINGS_FILE), systemSettingsPath(env)]
    .map(load).filter((s): s is Source => s !== undefined);
}

/** The source whose boolean at key wins the merge (the last one that sets it), or undefined when none sets it. */
function winner(srcs: Source[], key: string[]): { file: string; value: boolean } | undefined {
  let won: { file: string; value: boolean } | undefined;
  for (const s of srcs) {
    const value = hostConfigValueAt(s.doc, key);
    if (typeof value === "boolean") won = { file: s.file, value };
  }
  return won;
}

export const GEMINI_HOOKS_FROM = "0.21.0";
type HookKeys = "tools" | "hooks" | "both" | "hooksConfig";
/** [major, minor] of a semver text, or undefined when either part is not a number. */
function minorOf(version: string): [number, number] | undefined {
  const [major, minor] = version.split(".").map((p) => Number.parseInt(p, 10));
  return Number.isInteger(major) && Number.isInteger(minor) ? [major, minor] : undefined;
}
/** Which key set this Gemini CLI reads to run hooks; undefined when it has no extension hook loader. */
function hookKeys(version: string | undefined): HookKeys | undefined {
  const v = version === undefined ? undefined : minorOf(version);
  if (v === undefined || v[0] > 0 || v[1] >= 28) return "hooksConfig";
  if (v[1] >= 26) return "both";
  if (v[1] >= 24) return "hooks";
  if (v[1] >= 21) return "tools";
  return undefined;
}
/** True when this Gemini CLI version loads hooks from an extension's hooks/hooks.json. */
export function geminiLoadsExtensionHooks(version: string): boolean { return hookKeys(version) !== undefined; }

function ownHookEntry(entry: unknown): boolean {
  return typeof entry === "string" && entry.includes(HOOK_BUNDLE) && entry.includes(`${AGENT_FLAG} ${OWN_AGENT}`);
}

/** One line (what stops the hooks, and the fix), or undefined when no setting gates our hooks. version: the Gemini CLI
 *  version, which picks the keys it reads (undefined: the 0.28+ keys). */
export function geminiSettingsGate(env: Env, home: string, cwd: string, version?: string): string | undefined {
  const srcs = sources(env, home, cwd);
  // #1594 D-1594-GEMINI-ADMIN-WINNER-1: ExtensionManager reads the merged value, so the scope that wins decides.
  const admin = winner(srcs, ["admin", "extensions", "enabled"]);
  if (admin?.value === false) {
    return `${admin.file}: admin.extensions.enabled is false, so gemini loads no extension and runs no context-mode hook; an administrator must change it`;
  }
  const keys = hookKeys(version);
  const tools = winner(srcs, ["tools", "enableHooks"]);
  if (keys === "tools" && tools?.value !== true) {
    return `${tools?.file ?? userSettingsPath(env, home)}: gemini ${version} runs hooks when tools.enableHooks is true; set it to true`;
  }
  if ((keys === "hooks" || keys === "both") && tools?.value === false) {
    return `${tools.file}: gemini ${version} runs hooks when tools.enableHooks is true; set it to true`;
  }
  const hooks = keys === "hooks" ? winner(srcs, ["hooks", "enabled"]) : undefined;
  if (keys === "hooks" && hooks?.value !== true) {
    return `${hooks?.file ?? userSettingsPath(env, home)}: gemini ${version} runs hooks when hooks.enabled is true; set it to true`;
  }
  const hooksConfig = keys === "both" || keys === "hooksConfig" ? winner(srcs, ["hooksConfig", "enabled"]) : undefined;
  if (hooksConfig?.value === false) {
    return `${hooksConfig.file}: hooksConfig.enabled is false, so gemini runs no hook; set it to true`;
  }
  for (const s of srcs) {
    const off = hostConfigValueAt(s.doc, ["hooksConfig", "disabled"]);
    const own = Array.isArray(off) ? off.find(ownHookEntry) : undefined;
    if (own !== undefined) return `${s.file}: hooksConfig.disabled lists the context-mode hook (${own}), so gemini skips it; remove that entry`;
  }
  return undefined;
}
