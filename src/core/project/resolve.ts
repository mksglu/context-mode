// impl/02 §2, impl/00 §3.1 ProjectContext + §4, docs/architecture/PRD.md §5, ADR-0007 decision 4,
// DEVIATIONS D-M1-1, D-M1-5, D-M1-T3-2, D-M1-T3-3, D-M1-T3-5.
// One project source per host. Claude Code has one fixed order (D-FU-PS-1, ADR-0001): CLAUDE_PROJECT_DIR,
// then the hook payload cwd, then process.cwd(). Every other host: its one source; missing -> NO_PROJECT.
// D-CI-PERF-3: node:fs through getBuiltinModule; a static ESM import of node:fs also loads fs/promises, readline and streams.
const { existsSync, readFileSync, realpathSync, statSync } = process.getBuiltinModule("node:fs") as typeof import("node:fs");
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { AgentId } from "../contracts/agents.ts";
import {
  DB_FILE_NAME, GIT_COMMONDIR_FILE, GIT_DIR_NAME, GIT_HEAD_FILE, GIT_WORKTREE_LINE_PREFIX, GIT_BARE_LINE, GITDIR_FILE_PREFIX,
  PROJECTS_DIR_NAME, PROJECT_KEY_HEX_LEN, WORKSPACE_FOLDER_FLAG,
} from "../contracts/constants.ts";
import { CtxError } from "../contracts/errors.ts";
import type { ProjectContext, ProjectSourceKind } from "../contracts/types.ts";
import { resolveConfigDir } from "./config-dir.ts";
import { sha256Hex } from "./sha256.ts";

export interface ProjectSourceInput {
  env: NodeJS.ProcessEnv;
  argv: string[];
  cwd: string;
  piCwd?: string;
}

// D-M1-T3-2: the store may import contracts only (impl/00 §2), so the PRD §5 host table is
// mirrored here; it equals AdapterRow.projectSource in adapters/table.ts (ctx_doctor D7 compares them).
function sourceOf(agent: AgentId): ProjectSourceKind {
  switch (agent) {
    case "claude-code":
      return "env:CLAUDE_PROJECT_DIR";
    case "codex":
    case "copilot-cli":
    case "kiro":
      return "arg:--agent+cwd";
    case "vscode":
      return "arg:workspaceFolder";
    case "gemini":
    case "qwen":
    case "zcode":
    case "opencode":
      return "spawn-cwd";
    case "pi":
    case "omp": // ADR-0026: OMP passes ctx.cwd like Pi
      return "pi:ctx.cwd";
  }
}

function present(v: string | undefined): string | undefined {
  return v === undefined || v === "" ? undefined : v;
}

function dirOf(kind: ProjectSourceKind, src: ProjectSourceInput): string | undefined {
  switch (kind) {
    case "env:CLAUDE_PROJECT_DIR":
      // D-FU-PS-1: cwd is a common Claude Code hook input field (code.claude.com/docs/en/hooks).
      return present(src.env.CLAUDE_PROJECT_DIR) ?? present(src.cwd) ?? process.cwd();
    case "arg:--agent+cwd":
    case "spawn-cwd":
      return present(src.cwd);
    case "arg:workspaceFolder": {
      const i = src.argv.indexOf(WORKSPACE_FOLDER_FLAG);
      return i < 0 ? undefined : present(src.argv[i + 1]);
    }
    case "pi:ctx.cwd":
      return present(src.piCwd);
  }
}

// impl/02 §2 steps 1-3 and 5, read from disk the way git discovers a repo (D-M3-F-4, GS6: a git
// process costs 10-14 ms of the hook budget). Walk up from dir to the first <d>/.git that names a git
// dir with a HEAD: a .git dir is the git dir; a .git file holds "gitdir: <path>" (linked worktree,
// submodule). The common dir is <gitdir>/commondir when that file exists (linked worktree), else the
// git dir. worktree = <d>. Same answers as `git rev-parse --git-common-dir --show-toplevel`.
// D-M7-NG-1: no .git up to the filesystem root -> null; the caller keys the project by realpath(dir).
// D-CI-PERF-8: also returns the realpath of dir (`start`), so the non-git case does not realpath it twice.
// D-1409-MISSING-CWD-1 (#1409): an absolute dir that does not exist yet (Codex sends the workdir of "mkdir -p x && cd x")
// starts the walk at its nearest existing parent; NO_GIT_DIR for a relative name that does not exist, or when no dir up to the root exists.
function gitDirs(dir: string): { commonDir: string; worktree: string; start: string } | { commonDir: null; start: string } {
  let cur = nearestRealDir(dir);
  const start = cur;
  for (;;) {
    const gitDir = gitDirAt(join(cur, GIT_DIR_NAME));
    if (gitDir !== null) {
      const common = firstLine(join(gitDir, GIT_COMMONDIR_FILE));
      return { commonDir: realpathSync.native(common === null ? gitDir : resolve(gitDir, common)), worktree: cur, start };
    }
    const up = dirname(cur);
    if (up === cur) return { commonDir: null, start };
    cur = up;
  }
}

// realpath of dir, or of its nearest existing parent when dir does not exist yet (D-1409-MISSING-CWD-1).
// Only an absolute dir walks up: a host sends its workdir absolute, and a relative name that does not exist
// names no place of its own (walking it up would pick this process's own cwd), so it stays NO_GIT_DIR.
function nearestRealDir(dir: string): string {
  const walk = isAbsolute(dir);
  for (let d = walk ? resolve(dir) : dir; ; ) {
    try {
      // .native: one canonical letter case, so one repo always hashes to one projectKey (review-M1 #1).
      return realpathSync.native(d);
    } catch {
      const up = dirname(d);
      if (!walk || up === d) throw new CtxError("NO_GIT_DIR", { path: dir });
      d = up;
    }
  }
}

// <d>/.git -> the git dir it names, or null when it is absent or names no git dir (no HEAD).
function gitDirAt(dotGit: string): string | null {
  let gitDir: string;
  try {
    if (statSync(dotGit).isDirectory()) {
      gitDir = dotGit;
    } else {
      const line = firstLine(dotGit);
      if (line === null || !line.startsWith(GITDIR_FILE_PREFIX)) return null;
      gitDir = resolve(dirname(dotGit), line.slice(GITDIR_FILE_PREFIX.length));
    }
  } catch {
    return null;
  }
  return existsSync(join(gitDir, GIT_HEAD_FILE)) ? gitDir : null;
}

function firstLine(file: string): string | null {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return null;
  }
  const nl = text.indexOf("\n");
  const line = (nl < 0 ? text : text.slice(0, nl)).trim();
  return line === "" ? null : line;
}

function git(dir: string, args: string[]): string[] {
  // GS6 (D-M7-HP-1): child_process loads only on this lazy path (containmentRoot), not on every hook call.
  const { spawnSync } = process.getBuiltinModule("node:child_process") as typeof import("node:child_process");
  const r = spawnSync("git", args, { cwd: dir, shell: false, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  if (r.error !== undefined || r.status !== 0) throw new CtxError("NO_GIT_DIR", { path: dir });
  return r.stdout.split("\n").filter((l) => l !== "");
}

// D-SEC-CONTAIN-1 (M4, #954): the dirs a tool path may be in: this session's worktree first, then every worktree git has
// registered for the repo (a bare repo's own dir is not a worktree). The repo's parent dir is no longer a root: it held
// every folder next to the repo (D-M1-T3-3, D-M2-R7-1). A git that fails leaves the session's own worktree.
function realOrUndefined(p: string): string | undefined {
  try {
    return realpathSync.native(p);
  } catch {
    return undefined;
  }
}

function containmentRootsOf(dir: string): string[] {
  let lines: string[];
  try {
    lines = git(dir, ["worktree", "list", "--porcelain"]);
  } catch {
    return [dir];
  }
  // git prints "/" separators on Windows and the path as registered: each root is kept by its realpath (as `dir` is),
  // once; a worktree dir that is gone holds no file and is left out.
  const out = [dir];
  let last: string | undefined;
  for (const l of lines) {
    if (l.startsWith(GIT_WORKTREE_LINE_PREFIX)) {
      last = realOrUndefined(l.slice(GIT_WORKTREE_LINE_PREFIX.length));
      if (last !== undefined && !out.includes(last)) out.push(last);
    } else if (l === GIT_BARE_LINE && last !== undefined && last !== dir) {
      out.splice(out.indexOf(last), 1);
      last = undefined;
    }
  }
  return out;
}

/** impl/00 §4: resolve the project of this call from the agent's one named project source. */
export function resolveProject(agent: AgentId, src: ProjectSourceInput): ProjectContext {
  return resolveProjectFrom(sourceOf(agent), agent, src);
}

/** D-1458-ZED-CWD-1: resolve from one named source kind. A known MCP-only host with no --agent (Zed) uses "spawn-cwd" and
 *  the spawn-cwd agent row "gemini" for the journal agent column (ctx_doctor still names the host from clientInfo). */
export function resolveProjectFrom(source: ProjectSourceKind, agent: AgentId, src: ProjectSourceInput): ProjectContext {
  const dir = dirOf(source, src);
  if (dir === undefined) throw new CtxError("NO_PROJECT", { kind: source });
  // D-M7-NG-1, impl/02 §2: one fixed rule. A .git found walking up -> the project is its git common
  // dir and worktree is the dir that holds the .git. None -> the project is realpath(dir) itself:
  // worktree and containmentRoot are that dir, and no git process runs. A dir that does not exist
  // yet counts as its nearest existing parent (D-1409-MISSING-CWD-1).
  const repo = gitDirs(dir);
  const plain = repo.commonDir === null ? repo.start : undefined;
  const commonDir = repo.commonDir ?? repo.start;
  const worktree = repo.commonDir === null ? repo.start : repo.worktree;
  // D-CI-PERF-8: the store fields (key, dir, db path) are computed on first read and kept. A PreToolUse hook call
  // reads only worktree, so it no longer hashes the key, creates the data root or realpaths it (3 fs calls, one
  // mkdir with recursive, on every tool call). A missing HOME now throws NO_HOME at the first read, not here.
  let key: string | undefined;
  let pdir: string | undefined;
  // D-M3-F-3 (GS6): `git worktree list` runs on the first read of containmentRoots, not here. Only the
  // tools that check a path read it; the hook never does, so a hook call spawns git once, not twice.
  let roots: string[] | undefined;
  return {
    get projectKey(): string {
      // D-M7-HP-2 (GS6): plain-JS SHA-256, so the hook never loads node:crypto (~3 ms of process start).
      key ??= sha256Hex(commonDir).slice(0, PROJECT_KEY_HEX_LEN);
      return key;
    },
    get projectDir(): string {
      // D-M1-T3-5: the config dir comes from the process env, not src.env (src.env picks the project only).
      pdir ??= join(resolveConfigDir(process.env), PROJECTS_DIR_NAME, this.projectKey);
      return pdir;
    },
    get dbPath(): string {
      return join(this.projectDir, DB_FILE_NAME);
    },
    worktree,
    startDir: repo.start, // D-SEC-RULE-FILES-1 (H2): the started folder's realpath, where Claude Code reads project settings
    // D-SEC-CONTAIN-1: the session's own worktree (messages name it); containmentRoots holds every root.
    containmentRoot: worktree,
    get containmentRoots(): readonly string[] {
      roots ??= plain !== undefined ? [plain] : containmentRootsOf(worktree);
      return roots;
    },
    agent,
    source,
  };
}
