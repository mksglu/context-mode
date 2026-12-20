// D-R48-OWN-FILE-1 (#1326): is this Read target one of the agent's own instruction or skill files?
// Skill references, rule files and CLAUDE.md sit in the agent's own config dir (Claude Code: ~/.claude or
// $CLAUDE_CONFIG_DIR, plugin skills under plugins/cache) or in the shared ~/.agents/skills dir. They are
// instructions: the agent needs the whole text, so the Read deny and the PostToolUse replace let them through.
// Only Markdown files count; transcripts (.jsonl) and other data in the same dirs keep the normal rules.
// D-CI-PERF-3: node:fs through getBuiltinModule; a static ESM import of node:fs also loads fs/promises, readline and streams.
const { readdirSync, realpathSync } = process.getBuiltinModule("node:fs") as typeof import("node:fs");
import { extname, join, resolve, sep } from "node:path";
import type { AgentId } from "../contracts/agents.ts";
import { AGENT_FILE_EXT, AGENT_HOME_DIR, SHARED_SKILLS_DIR } from "../contracts/constants.ts";
import {
  claudeDirOf, codexDirOf, copilotDirOf, geminiDirOf, homeDirOf, kiroDirOf, opencodeDirOf, piAgentDirOf, vscodeUserDirOf,
} from "../project/config-dir.ts";
import { hasParentStep, isInsideAny, isLexicallyInsideAny } from "../project/contain.ts";

const SKILLS_DIR_NAME = "skills"; // <own dir>/skills: where each agent keeps its installed skills

/** The dirs this agent reads its own instruction and skill files from, plus the shared skill dir. */
export function ownDirsOf(agent: AgentId, env: NodeJS.ProcessEnv): string[] {
  const home = homeDirOf(env);
  if (home === null) return [];
  const shared = join(home, ...SHARED_SKILLS_DIR);
  const own = agent === "claude-code" ? [claudeDirOf(env, home)]
    : agent === "codex" ? [codexDirOf(env, home)]
    : agent === "gemini" ? [geminiDirOf(env, home)]
    : agent === "copilot-cli" ? [copilotDirOf(env, home)]
    : agent === "kiro" ? [kiroDirOf(env, home)]
    : agent === "opencode" ? [opencodeDirOf(env, home)]
    : agent === "pi" ? [piAgentDirOf(env, home)]
    : agent === "vscode" ? [join(home, ...AGENT_HOME_DIR.vscode), vscodeUserDirOf(env, home)]
    : [join(home, ...AGENT_HOME_DIR[agent])];
  return [...own, shared];
}

/** True when `p` (the path as the tool gave it, relative to `cwd`) is a Markdown file inside one of this agent's own
 *  dirs, by realpath components or, for a link the user made under the dir (D-R54-OWN-FILE-LINK-1, #1345:
 *  ~/.claude/skills/<s> -> ~/dotfiles/...), by the path as written. The ".." check runs on `p` before path.resolve:
 *  resolve folds "link/.." to the link's dir, but the OS reads the parent of the link target. */
export function isOwnFile(agent: AgentId, cwd: string, p: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (extname(p).toLowerCase() !== AGENT_FILE_EXT) return false;
  const dirs = ownDirsOf(agent, env);
  const abs = resolve(cwd, p);
  return (!hasParentStep(cwd, p) && isLexicallyInsideAny(dirs, abs)) || isInsideAny(dirs, abs) || inLinkedSkill(dirs, abs);
}

/** D-1578-OWN-LINK-SOURCE-1 (#1578): `abs` is inside the target of a link in this agent's skills dirs (<own dir>/skills
 *  and the shared skills dir), or inside such a skills dir when it is a link itself. A tool that keeps one copy of a skill
 *  and links it into each agent (Skillshare) leaves the task text pointing at the copy: that copy is the installed skill,
 *  so a Markdown file in it is the agent's own file by its own path too. The dirs are read on each call (a link can
 *  change); the callers ask only for a Markdown file over the one-read limit, and a missing file reads no dir. */
function inLinkedSkill(dirs: readonly string[], abs: string): boolean {
  const q = realOf(abs);
  if (q === undefined) return false;
  const qc = parts(q);
  const holds = (root: string | undefined): boolean => {
    if (root === undefined) return false;
    const rc = parts(root);
    return qc.length >= rc.length && rc.every((c, i) => c === qc[i]);
  };
  // The last entry of ownDirsOf is the shared skills dir itself; each other dir holds its skills under SKILLS_DIR_NAME.
  const skillDirs = dirs.map((d, i) => (i === dirs.length - 1 ? d : join(d, SKILLS_DIR_NAME)));
  for (const dir of skillDirs) {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue; // no such dir
    }
    if (holds(realOf(dir))) return true;
    for (const e of entries) if (e.isSymbolicLink() && holds(realOf(join(dir, e.name)))) return true;
  }
  return false;
}

function parts(p: string): string[] {
  return p.split(sep).filter((c) => c !== "");
}

// .native, as contain.ts real(): the OS realpath, letter case folded on case-insensitive volumes, one call.
function realOf(p: string): string | undefined {
  try {
    return realpathSync.native(p);
  } catch {
    return undefined; // missing, or a dangling link
  }
}
