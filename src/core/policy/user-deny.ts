// impl/08 §4 (module enforcement): the user's own deny rules. DECISIONS-r9 E2 (fail-closed signal), V17
// (Read glob anchors). DEVIATIONS D-M3-E2-1..4. No regex: patterns are walked by a hand-written glob matcher.
// D-CI-PERF-3: node:fs through getBuiltinModule; a static ESM import of node:fs also loads fs/promises, readline and streams.
const { lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } = process.getBuiltinModule("node:fs") as typeof import("node:fs");
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { AgentId } from "../contracts/agents.ts";
import type { ProjectContext } from "../contracts/types.ts";
import {
  CLAUDE_CONFIG_DIR_ENV, MAX_LINK_HOPS, MAX_PARSED_RULES, MANAGED_SETTINGS_DIR_ENV, MANAGED_SETTINGS_DIRS, MANAGED_SETTINGS_DROPIN_DIR, MANAGED_SETTINGS_FILE, REQUIRE_SECURITY_ENV,
} from "../contracts/constants.ts";
import { claudeDirOf, homeDirOf } from "../project/config-dir.ts";
import { hostText } from "../ops/host-text.ts";

// Host file names, not tunable values (same rule as index/walk.ts GITIGNORE). D-M3-E2-2.
const CLAUDE_DIR = ".claude";
const LOCAL_SETTINGS = "settings.local.json";
const SETTINGS = "settings.json";

const BASH_TOOL = "Bash";
const READ_TOOL = "Read";
const POWERSHELL_TOOL = "PowerShell";
const PREFIX_RULE = ":*";     // Bash(cmd:*) = cmd alone, or cmd + whitespace + anything
const ABS_ANCHOR = "//";      // Read(//abs/**): absolute path, any root
const HOME_ANCHOR = "~/";     // Read(~/x/**): $HOME + "/x/**"
const PROJECT_ANCHOR = "./";  // Read(./x/**): path relative to projectDir only
const PARENT = "..";
const WHITESPACE = " \t\n\r";

/**
 * What a deny pattern is tested against. Bash: the raw command text. Read: the resolved absolute path.
 * D-SEC-READ-MATCH-1: `projectDirs` are the dirs a relative (`path`, `./path`) or a settings-root (`/path`) rule is read
 * from (the hook's cwd, the folder the session started in, the worktree); `projectDir` is the one-dir form. `userDir` is
 * the user's Claude config dir, the root of a user rule's `/path` (default: from process.env). `platform` picks the
 * letter-case and drive rules (default: process.platform).
 */
export interface DenySubject { tool: string; projectDir?: string; projectDirs?: readonly string[]; userDir?: string; platform?: NodeJS.Platform; }
const BASH_SUBJECT: DenySubject = Object.freeze({ tool: BASH_TOOL });

/** D-SEC-RULE-FILES-1 (H1): the OS dir of Claude Code's managed settings. */
export function managedSettingsDir(platform: NodeJS.Platform = process.platform): string {
  return platform === "darwin" || platform === "win32" ? MANAGED_SETTINGS_DIRS[platform] : MANAGED_SETTINGS_DIRS.linux;
}

/** One settings file to read; `managed` files fail closed when present and bad. A listing that cannot be read is `bad`. */
interface RuleFile { file: string; managed: boolean; bad?: true }

const JSON_EXT = ".json";
const FLAG_ON = "1";

/** managed-settings.json, then every *.json of managed-settings.d in name order, for each managed dir. */
function managedFiles(env: NodeJS.ProcessEnv): RuleFile[] {
  const dirs = [managedSettingsDir()];
  const extra = env[MANAGED_SETTINGS_DIR_ENV];
  if (extra !== undefined && extra !== "" && !dirs.includes(extra)) dirs.push(extra);
  const out: RuleFile[] = [];
  for (const dir of dirs) {
    // One stat that does not throw: most machines have no managed dir, and a thrown ENOENT costs more than the read.
    try {
      if (statSync(dir, { throwIfNoEntry: false }) === undefined) continue;
    } catch {
      out.push({ file: dir, managed: true, bad: true });
      continue;
    }
    out.push({ file: join(dir, MANAGED_SETTINGS_FILE), managed: true });
    const dropin = join(dir, MANAGED_SETTINGS_DROPIN_DIR);
    let names: string[];
    try {
      names = readdirSync(dropin);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT" && (err as NodeJS.ErrnoException).code !== "ENOTDIR") out.push({ file: dropin, managed: true, bad: true });
      continue;
    }
    for (const n of names.filter((x) => x.endsWith(JSON_EXT)).sort()) out.push({ file: join(dropin, n), managed: true });
  }
  return out;
}

/**
 * Deny-config files for an agent: managed first (D-SEC-RULE-FILES-1, H1), then each project dir (local, then shared),
 * then the user. Only claude-code documents them (D-M3-E2-1).
 */
function denyFiles(projectDirs: readonly string[], agent: AgentId, env: NodeJS.ProcessEnv): RuleFile[] {
  if (agent !== "claude-code") return [];
  const userDir = userRulesDir(env);
  const project = projectDirs.flatMap((d) => [join(d, CLAUDE_DIR, LOCAL_SETTINGS), join(d, CLAUDE_DIR, SETTINGS)]);
  const files = [...project, ...(userDir === null ? [] : [join(userDir, SETTINGS)])];
  return [...managedFiles(env), ...files.filter((f, i) => files.indexOf(f) === i).map((file) => ({ file, managed: false }))];
}

/** D-SEC-RULE-FILES-1 (H2): the dirs a project's settings are read from: the folder the session started in, then the
 *  worktree (git root), once each. Claude Code reads the started folder; the git root's rules applied before and stay. */
export function ruleDirsOf(project: Pick<ProjectContext, "worktree" | "startDir">): string[] {
  const start = project.startDir;
  return start === undefined || start === project.worktree ? [project.worktree] : [start, project.worktree];
}

type FileDeny = { kind: "absent" } | { kind: "bad" } | { kind: "ok"; deny: string[]; ask: string[] };

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function readOne(file: string): FileDeny {
  let text: string;
  try {
    // A missing file is the common case: a stat that does not throw is cheaper than a thrown ENOENT.
    if (statSync(file, { throwIfNoEntry: false }) === undefined) return { kind: "absent" };
    text = hostText(readFileSync(file, "utf8"));
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? { kind: "absent" } : { kind: "bad" };
  }
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    return { kind: "bad" };
  }
  if (!isObject(doc)) return { kind: "bad" };
  const perms = doc.permissions;
  if (perms === undefined) return { kind: "ok", deny: [], ask: [] };
  if (!isObject(perms)) return { kind: "bad" };
  const deny = ruleList(perms.deny);
  const ask = ruleList(perms.ask);
  return deny === null || ask === null ? { kind: "bad" } : { kind: "ok", deny, ask };
}

/** One permissions list: absent = [], else every entry a string; null otherwise. */
function ruleList(v: unknown): string[] | null {
  if (v === undefined) return [];
  return Array.isArray(v) && v.every((p) => typeof p === "string") ? (v as string[]) : null;
}

/**
 * impl/08 §4.1. Raw deny patterns, managed files first, then project files, then the user file, unchanged.
 * [] when no deny-config file exists; null when files are present and none can be read or parsed (E2: decide.ts
 * denies every PreToolUse under REQUIRE_SECURITY_ENV="1", else treats null as []). A file that does not parse while
 * another one does is skipped (D-1470-SETTINGS-SKIP-1). `closed` rules (a bad managed file) give null too.
 */
export function readUserDeny(projectDir: string | readonly string[], agent: AgentId, env: NodeJS.ProcessEnv = process.env): string[] | null {
  const r = readUserRules(projectDir, agent, env);
  return r === null || r.closed === true ? null : r.deny;
}

/**
 * D-1465-CC-ASK-1: permissions.deny and permissions.ask in one read, same files, same order.
 * null: present files and none parsed (E2), or, under REQUIRE_SECURITY_ENV="1", any present file that does not
 * (D-SEC-RULE-FILES-1, L2). `closed: true`: a present managed file did not parse; the policy fails closed with or
 * without the flag (H1). `projectDir`: one dir, or the dirs of ruleDirsOf.
 */
export function readUserRules(projectDir: string | readonly string[], agent: AgentId, env: NodeJS.ProcessEnv = process.env): UserRules | null {
  const all = readAll(typeof projectDir === "string" ? [projectDir] : projectDir, agent, env);
  if (all.managedBad) return { deny: all.deny, ask: all.ask, closed: true };
  if (all.bad.length > 0 && (!all.read || env[REQUIRE_SECURITY_ENV] === FLAG_ON)) return null;
  return { deny: all.deny, ask: all.ask };
}

/** The user's rules; `closed` only when a managed settings file is present and bad (D-SEC-RULE-FILES-1). */
export interface UserRules { deny: string[]; ask: string[]; closed?: true }

/**
 * D-1470-SETTINGS-SKIP-1: each settings file on its own, as Claude Code reads them. A present file that does not parse
 * (or has the wrong shape) is skipped and named in `bad`; the rules of the files that parse still apply. `read`: at
 * least one present file parsed. `managedBad`: a bad one is a managed file (D-SEC-RULE-FILES-1).
 */
function readAll(projectDirs: readonly string[], agent: AgentId, env: NodeJS.ProcessEnv): { deny: string[]; ask: string[]; bad: string[]; read: boolean; managedBad: boolean } {
  const deny: string[] = [];
  const ask: string[] = [];
  const bad: string[] = [];
  let read = false;
  let managedBad = false;
  for (const f of denyFiles(projectDirs, agent, env)) {
    const r: FileDeny = f.bad === true ? { kind: "bad" } : readOne(f.file);
    if (r.kind === "bad") {
      bad.push(f.file);
      if (f.managed) managedBad = true;
    }
    if (r.kind === "ok") {
      read = true;
      deny.push(...r.deny);
      ask.push(...r.ask);
    }
  }
  return { deny, ask, bad, read, managedBad };
}

/** D-1470-SETTINGS-SKIP-1, for ctx_doctor D10: the present settings files whose rules are skipped, and whether another file parsed. */
export function skippedRuleFiles(projectDir: string | readonly string[], agent: AgentId, env: NodeJS.ProcessEnv): { bad: string[]; othersApply: boolean } {
  const all = readAll(typeof projectDir === "string" ? [projectDir] : projectDir, agent, env);
  return { bad: all.bad, othersApply: all.read };
}

// ---- glob matcher (no regex) ----

type GlobTok = { t: "lit"; c: string } | { t: "any1" } | { t: "star" } | { t: "globstar" } | { t: "globstarDir" } | { t: "class"; neg: boolean; set: string };

const CLASS_OPEN = "[";
const CLASS_CLOSE = "]";
const CLASS_NOT = "!^";
const CLASS_RANGE = "-";
const RANGE_SPAN = "-z".length; // the "-" and the last char of a range

/**
 * D-SEC-READ-MATCH-1 (L3): a gitignore character class at `i` (`[abc]`, `[a-z]`, `[!x]`, `[^x]`, `]` first is a
 * literal), as the token and the offset past it; null when no `]` closes it (then the `[` is a literal).
 */
function classAt(glob: string, i: number): { tok: GlobTok; end: number } | null {
  let j = i + CLASS_OPEN.length;
  const neg = j < glob.length && CLASS_NOT.includes(glob[j]);
  if (neg) j++;
  const from = j;
  if (glob[j] === CLASS_CLOSE) j++;
  while (j < glob.length && glob[j] !== CLASS_CLOSE) j++;
  if (j >= glob.length) return null;
  return { tok: { t: "class", neg, set: glob.slice(from, j) }, end: j + CLASS_CLOSE.length };
}

function inClass(set: string, ch: string): boolean {
  for (let k = 0; k < set.length; k++) {
    if (k + RANGE_SPAN < set.length && set[k + 1] === CLASS_RANGE) {
      if (ch >= set[k] && ch <= set[k + RANGE_SPAN]) return true;
      k += RANGE_SPAN;
    } else if (set[k] === ch) return true;
  }
  return false;
}

function tokenize(glob: string, path: boolean): GlobTok[] {
  const toks: GlobTok[] = [];
  let i = 0;
  while (i < glob.length) {
    const c = glob[i];
    if (c === "*" && path && glob[i + 1] === "*") {
      const dir = glob[i + "**".length] === "/";
      toks.push({ t: dir ? "globstarDir" : "globstar" });
      i += dir ? "**/".length : "**".length;
      continue;
    }
    if (c === CLASS_OPEN && path) {
      const cls = classAt(glob, i);
      if (cls !== null) { toks.push(cls.tok); i = cls.end; continue; }
    }
    if (c === "*") {
      if (toks.length === 0 || toks[toks.length - 1].t !== "star") toks.push({ t: "star" });
    } else if (c === "?") toks.push({ t: "any1" });
    else toks.push({ t: "lit", c });
    i++;
  }
  return toks;
}

/**
 * Glob match by dynamic programming over (token, text offset), O(tokens x text), two rows of memory.
 * Result: starts[j] = 1 when the glob matches text[j..m] for some end m with ends[m] = 1.
 * D-DENY-LINEAR-1: every start and every end in one pass, so a prefix rule or a scan from each command start
 * costs one pass, not one pass per offset.
 * Command mode: * is any run of chars (newlines too), ? one char. Path mode: * and ? never match "/",
 * ** matches anything, a "**" + "/" pair matches zero or more whole directories.
 */
function matchStarts(toks: GlobTok[], text: string, path: boolean, ends: Uint8Array): Uint8Array {
  const n = text.length;
  let next: Uint8Array = ends; // no tokens left: matches only where an allowed end is
  let cur: Uint8Array = new Uint8Array(n + 1);
  for (let i = toks.length - 1; i >= 0; i--) {
    const tok = toks[i];
    if (next === ends) next = Uint8Array.from(ends);
    let acc = 0; // globstarDir: some k > j with text[k-1] === "/" and next[k]
    for (let j = n; j >= 0; j--) {
      const has = j < n;
      const ch = has ? text[j] : "";
      switch (tok.t) {
        case "lit": cur[j] = has && ch === tok.c ? next[j + 1] : 0; break;
        case "any1": cur[j] = has && !(path && ch === "/") ? next[j + 1] : 0; break;
        case "class": cur[j] = has && ch !== "/" && inClass(tok.set, ch) !== tok.neg ? next[j + 1] : 0; break;
        case "star": cur[j] = next[j] || (has && !(path && ch === "/") ? cur[j + 1] : 0); break;
        case "globstar": cur[j] = next[j] || (has ? cur[j + 1] : 0); break;
        case "globstarDir":
          if (has && ch === "/" && next[j + 1]) acc = 1;
          cur[j] = next[j] || acc;
          break;
      }
    }
    const done = cur;
    cur = next;
    next = done;
  }
  return next;
}

/** Whole-string match: one end, at the text's end. */
function globMatch(glob: string, text: string, path: boolean): boolean {
  const toks = tokenize(glob, path);
  const first = toks[0];
  if (first !== undefined && first.t === "lit" && text[0] !== first.c) return false; // fast no
  const ends = new Uint8Array(text.length + 1);
  ends[text.length] = 1;
  return matchStarts(toks, text, path, ends)[0] === 1;
}

// D-SEC-READ-MATCH-1 (L1): a bare tool name (`Bash`, `Read`, `WebFetch`) matches every call of that tool, as `(*)`;
// a path tool's bare name is `(**)`, every path.
const PATH_TOOLS: readonly string[] = [READ_TOOL, "Edit", "Write"];
const BARE_COMMAND_GLOB = "*";
const BARE_PATH_GLOB = "**";

function isBareName(pattern: string): boolean {
  if (pattern === "") return false;
  for (const ch of pattern) {
    if (!((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || (ch >= "0" && ch <= "9") || ch === "_")) return false;
  }
  return true;
}

type ParsedRule = { tool: string; glob: string; lowHead?: string };
// One parse per rule text: a long ctx_execute script checks every segment against the same few rules.
const parsedRules = new Map<string, ParsedRule | null>();

function parsePattern(pattern: string): ParsedRule | null {
  let p = parsedRules.get(pattern);
  if (p !== undefined) return p;
  if (parsedRules.size >= MAX_PARSED_RULES) parsedRules.clear();
  p = parseRule(pattern);
  parsedRules.set(pattern, p);
  return p;
}

function parseRule(pattern: string): ParsedRule | null {
  const open = pattern.indexOf("(");
  if (open < 0) return isBareName(pattern) ? { tool: pattern, glob: PATH_TOOLS.includes(pattern) ? BARE_PATH_GLOB : BARE_COMMAND_GLOB } : null;
  if (open < 1 || !pattern.endsWith(")")) return null;
  const glob = pattern.slice(open + 1, pattern.length - ")".length);
  return glob === "" ? null : { tool: pattern.slice(0, open), glob };
}

/**
 * Starts at which a command rule matches. `cmd:*` = the head, then the text end or whitespace (one pass,
 * D-DENY-LINEAR-1); any other glob must reach the text end.
 */
function commandStarts(glob: string, text: string): Uint8Array {
  const n = text.length;
  const ends = new Uint8Array(n + 1);
  ends[n] = 1;
  if (!glob.endsWith(PREFIX_RULE)) return matchStarts(tokenize(glob, false), text, false, ends);
  for (let k = 0; k < n; k++) if (WHITESPACE.includes(text[k])) ends[k] = 1;
  return matchStarts(tokenize(glob.slice(0, glob.length - PREFIX_RULE.length), false), text, false, ends);
}

function matchCommand(glob: string, text: string): boolean {
  return literalsPresent(glob, text) && commandStarts(glob, text)[0] === 1;
}

/**
 * D-1433-DENY-CODE-1: fast no. In command mode * and ? match any chars, so every literal run of the glob must
 * appear in the text for a match; a missing run skips the O(tokens x text) pass (long ctx_execute code).
 */
function literalsPresent(glob: string, text: string): boolean {
  const body = glob.endsWith(PREFIX_RULE) ? glob.slice(0, glob.length - PREFIX_RULE.length) : glob;
  let run = "";
  for (let i = 0; i <= body.length; i++) {
    const c = i < body.length ? body[i] : "*";
    if (c !== "*" && c !== "?") {
      run += c;
      continue;
    }
    if (run !== "" && !text.includes(run)) return false;
    run = "";
  }
  return true;
}

/**
 * D-DENY-LINEAR-1: first Bash rule that matches `text` from any offset j with `from[j] = 1`, or null.
 * One pass per rule, whatever the number of offsets (the parse-error "could match" scan, D-M3-E4-8).
 */
export function denyPatternFromAny(text: string, patterns: string[], from: Uint8Array): string | null {
  for (const pattern of patterns) {
    const p = parsePattern(pattern);
    if (p === null || p.tool !== BASH_TOOL) continue;
    const starts = commandStarts(p.glob, text);
    for (let j = 0; j <= text.length; j++) if (from[j] === 1 && starts[j] === 1) return pattern;
  }
  return null;
}

// ---- code text (#1470, D-1470-CODE-TEXT-1) ----

const CODE_WORD_PUNCT = "_-.$"; // part of a word in code text: `os.rmdir`, `--rm`, `git-rm`, `$rm` are no command start or end
const ASCII_LAST = "\u007f";
const SPACE_OR_TAB = " \t";

/** ASCII letter or digit, a CODE_WORD_PUNCT char, or any non-ASCII char. */
function isCodeWord(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || (ch >= "0" && ch <= "9") || ch > ASCII_LAST || CODE_WORD_PUNCT.includes(ch);
}

/**
 * Allowed ends in code text. `cmd:*`: the text end or any char that is not a word char (whitespace, a quote, a
 * bracket, `;`), so `os.system('rm')` ends at the quote. Any other glob: the text end or a char that is neither a word
 * char nor a space or tab (a quote, a bracket, a line end), so an exact rule does not match a longer command.
 */
function codeEnds(text: string, prefix: boolean): Uint8Array {
  const n = text.length;
  const ends = new Uint8Array(n + 1);
  ends[n] = 1;
  for (let k = 0; k < n; k++) {
    const ch = text[k];
    if (!isCodeWord(ch) && (prefix || !SPACE_OR_TAB.includes(ch))) ends[k] = 1;
  }
  return ends;
}

/**
 * D-1470-CODE-TEXT-1: first Bash rule that matches a command written anywhere in code text (ctx_execute code in a
 * non-shell language, python -c / node -e code), or null. A command starts at the text start or after a char that is
 * not a word char, so `farm` and `os.rmdir` are not `rm`. The match is on the code text as written; a command the code
 * builds at run time (string concatenation, decoding) is not in the text. One matcher pass per rule (D-DENY-LINEAR-1);
 * a rule whose literal runs are not all in the text costs no pass.
 */
export function codeTextHit(text: string, patterns: string[], tool: string = BASH_TOOL): string | null {
  // D-SEC-SHELL-1 (L6): PowerShell ignores letter case, so its rules are read on folded text.
  const fold = tool === POWERSHELL_TOOL;
  const t = fold ? text.toLowerCase() : text;
  const hit = codeTextHitIn(t, patterns, tool, fold);
  if (hit !== null) return hit;
  // D-SEC-ARGV-1: only a rule with a space can need the argv reading, and only when its first word is in the code.
  const spaced = patterns.filter((pattern) => {
    const p = parsePattern(pattern);
    if (p === null || p.tool !== tool) return false;
    const g = fold ? p.glob.toLowerCase() : p.glob;
    const space = g.indexOf(" ");
    return space > 0 && t.includes(g.slice(0, space));
  });
  if (spaced.length === 0) return null;
  const joined = argvJoined(t);
  return joined === t ? null : codeTextHitIn(joined, spaced, tool, fold);
}

const QUOTES = "\"'`";
const ARGV_SEP = ",";
const LIST_OPEN = "[";
const CODE_SPACE = " \t\n\r";

/**
 * D-SEC-ARGV-1: the code text with each argv list separator read as one space: a closing quote, a comma, an optional
 * "[" (spawn("sudo", ["id"])) and the next opening quote, spaces and line ends between them allowed. So
 * ["sudo", "id"] reads as "sudo id" and a rule with a space (Bash(sudo *)) matches it as it does a command string.
 * The same text when the code has no such separator. String scanning from comma to comma, no regex.
 */
export function argvJoined(text: string): string {
  let out = "";
  let from = 0;
  for (let c = text.indexOf(ARGV_SEP); c !== -1; c = text.indexOf(ARGV_SEP, c + 1)) {
    let q = c - 1;
    while (q >= from && CODE_SPACE.includes(text[q])) q--;
    if (q < from || !QUOTES.includes(text[q])) continue;
    let k = c + 1;
    while (k < text.length && CODE_SPACE.includes(text[k])) k++;
    if (text[k] === LIST_OPEN) {
      k++;
      while (k < text.length && CODE_SPACE.includes(text[k])) k++;
    }
    if (k >= text.length || !QUOTES.includes(text[k])) continue;
    out += text.slice(from, q) + " ";
    from = k + 1;
    c = k;
  }
  return from === 0 ? text : out + text.slice(from);
}

function codeTextHitIn(text: string, patterns: string[], tool: string, fold: boolean): string | null {
  let prefixEnds: Uint8Array | null = null;
  let exactEnds: Uint8Array | null = null;
  for (const pattern of patterns) {
    const p = parsePattern(pattern);
    if (p === null || p.tool !== tool) continue;
    const glob = fold ? p.glob.toLowerCase() : p.glob;
    if (!literalsPresent(glob, text)) continue;
    const prefix = glob.endsWith(PREFIX_RULE);
    const ends = prefix ? (prefixEnds ??= codeEnds(text, true)) : (exactEnds ??= codeEnds(text, false));
    const body = prefix ? glob.slice(0, glob.length - PREFIX_RULE.length) : glob;
    const starts = matchStarts(tokenize(body, false), text, false, ends);
    for (let j = 0; j <= text.length; j++) {
      if (starts[j] === 1 && (j === 0 || !isCodeWord(text[j - 1]))) return pattern;
    }
  }
  return null;
}

const DRIVE_SEP = ":";
const DRIVE = "c:"; // a drive prefix, for its length
const DRIVE_SEGMENT = "/c"; // a drive written as a rule segment (`//c/...`), for its length
const DIR_ALL = "/**";
const ANY_DIR = "**/";

function platformOf(s: DenySubject): NodeJS.Platform {
  return s.platform ?? process.platform;
}

/** D-SEC-READ-MATCH-1 (M6): macOS and Windows file systems ignore letter case, so their Read rules do too. */
export function foldsCase(platform: NodeJS.Platform): boolean {
  return platform === "darwin" || platform === "win32";
}

function isLetter(ch: string | undefined): boolean {
  return ch !== undefined && ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z"));
}

/** `C:/x` -> `c:/x`: a drive letter in either case names one drive. */
function lowerDrive(p: string): string {
  return isLetter(p[0]) && p[1] === DRIVE_SEP && p[DRIVE.length] === "/" ? p[0].toLowerCase() + p.slice(1) : p;
}

/** A path or glob as the matcher reads it: "/" separators (also "\\" on Windows), drive letter in lower case, and the
 *  whole text in lower case where the file system ignores case. */
function normPath(p: string, platform: NodeJS.Platform): string {
  const slashed = platform === "win32" || sep !== "/" ? p.split("\\").join("/") : p;
  const d = lowerDrive(slashed);
  return foldsCase(platform) ? d.toLowerCase() : d;
}

function basesOf(s: DenySubject): string[] {
  const out = s.projectDirs !== undefined ? [...s.projectDirs] : [];
  if (s.projectDir !== undefined && !out.includes(s.projectDir)) out.push(s.projectDir);
  return out;
}

/**
 * D-SEC-READ-RULES-1: a `path` or `./path` Read rule as Claude Code reads it (docs "How path patterns match"): gitignore
 * under the current directory. A `path` rule with no slash (`.env`, `*.pem`) matches at any depth, and so does a
 * deny or ask `dir/**`; any other shape is anchored at the directory. A rule that matches a directory matches the files
 * under it, so the path and each of its parent directories are tried. `glob`, `target` and `bases` are normalized.
 */
function relativeRuleHit(glob: string, target: string, bases: readonly string[]): boolean {
  const anchored = glob.startsWith(PROJECT_ANCHOR);
  let g = anchored ? glob.slice(PROJECT_ANCHOR.length) : glob;
  while (g.endsWith("/")) g = g.slice(0, g.length - 1);
  if (g === "") return false;
  const slash = g.indexOf("/");
  const floating = !anchored && (slash === -1 || (g.endsWith(DIR_ALL) && slash === g.length - DIR_ALL.length));
  const full = floating && !g.startsWith(ANY_DIR) ? ANY_DIR + g : g;
  for (const base of bases) {
    const rel = relative(base, target);
    if (rel === "" || rel === PARENT || rel.startsWith(PARENT + sep) || rel.startsWith(PARENT + "/") || isAbsolute(rel)) continue;
    let cand = toSlash(rel);
    for (;;) {
      if (globMatch(full, cand, true)) return true;
      const up = cand.lastIndexOf("/");
      if (up <= 0) break;
      cand = cand.slice(0, up);
    }
  }
  return false;
}

function toSlash(p: string): string {
  return sep === "/" ? p : p.split(sep).join("/");
}

/** The user's Claude config dir ($CLAUDE_CONFIG_DIR, else <home>/.claude), or null with no home. */
export function userRulesDir(env: NodeJS.ProcessEnv): string | null {
  const cfg = env[CLAUDE_CONFIG_DIR_ENV];
  if (cfg !== undefined && cfg !== "") return cfg;
  const home = homeDirOf(env);
  return home === null ? null : claudeDirOf(env, home);
}

// DECISIONS-r9 V17 anchors; any other pattern is matched against the absolute path as written (D-M3-E2-3), and a
// `path` rule also as Claude Code reads it, relative to the current directory (D-SEC-READ-RULES-1).
// D-SEC-READ-MATCH-1: `/path` is relative to the settings root (each project dir, and the user's config dir) and still
// to the filesystem root; `//path` is the filesystem root only; on Windows `//c/x` is drive c:. Case folds on macOS and
// Windows (M6).
function matchPath(glob: string, absPath: string, subject: DenySubject): boolean {
  const platform = platformOf(subject);
  const g0 = normPath(glob, platform);
  const target = normPath(absPath, platform);
  const bases = basesOf(subject).map((b) => normPath(b, platform));
  if (g0.startsWith(PROJECT_ANCHOR)) return relativeRuleHit(g0, target, bases);
  if (g0.startsWith(ABS_ANCHOR)) {
    let g = g0.slice(ABS_ANCHOR.length - "/".length);
    // Windows: `//c/Users/x` is c:/Users/x (Claude Code's drive form).
    if (platform === "win32" && isLetter(g[1]) && (g[DRIVE_SEGMENT.length] === "/" || g.length === DRIVE_SEGMENT.length)) g = g[1].toLowerCase() + DRIVE_SEP + g.slice(DRIVE_SEGMENT.length);
    // Windows: "//tmp/x" is drive-less; resolve() put the current drive in front of the target.
    const driveless = isLetter(target[0]) && target[1] === DRIVE_SEP ? target.slice(DRIVE.length) : target;
    return globMatch(g, target, true) || globMatch(g, driveless, true);
  }
  if (g0.startsWith(HOME_ANCHOR)) {
    const home = homeDirOf(process.env);
    return home !== null && globMatch(normPath(home, platform) + g0.slice(HOME_ANCHOR.length - "/".length), target, true);
  }
  if (globMatch(g0, target, true)) return true;
  if (!g0.startsWith("/")) return !(isLetter(g0[0]) && g0[1] === DRIVE_SEP) && relativeRuleHit(g0, target, bases);
  // `/path`: under each settings root.
  const userDir = subject.userDir ?? userRulesDir(process.env);
  const roots = userDir === null ? bases : [...bases, normPath(userDir, platform)];
  return roots.some((r) => globMatch((r.endsWith("/") ? r.slice(0, r.length - 1) : r) + g0, target, true));
}

/**
 * D-SEC-READ-MATCH-1 (S0): every name a Read of `abs` reaches the file by: the path as written, each link hop of its last
 * part (a chain), and the real path (every link in every part followed; for a path that does not exist yet, the real
 * path of its nearest existing parent plus the rest). A part that cannot be read ends the walk; nothing throws.
 */
export function resolvedForms(abs: string): string[] {
  const real = realOrNearest(abs);
  if (real === abs) return [abs]; // no part of the path is a link: the one name it has (the common case, one call)
  const out = [abs];
  let cur = abs;
  for (let hop = 0; hop < MAX_LINK_HOPS; hop++) {
    let link: string;
    try {
      if (lstatSync(cur, { throwIfNoEntry: false })?.isSymbolicLink() !== true) break;
      link = readlinkSync(cur);
    } catch {
      break;
    }
    cur = resolve(dirname(cur), link);
    if (out.includes(cur)) break;
    out.push(cur);
  }
  if (real !== undefined && !out.includes(real)) out.push(real);
  return out;
}

function realOrNearest(abs: string): string | undefined {
  const rest: string[] = [];
  for (let dir = abs; ; ) {
    try {
      const r = realpathSync.native(dir);
      return rest.length === 0 ? r : join(r, ...rest);
    } catch {
      const up = dirname(dir);
      if (up === dir) return undefined;
      rest.unshift(basename(dir));
      dir = up;
    }
  }
}

// The real path of a fixed dir (cwd, started folder, worktree) is asked on every Read check; only a found one is kept,
// so a dir made later is still seen (the same rule as contain.ts realRoot).
const realDirs = new Map<string, string>();
function realDir(dir: string): string | undefined {
  const hit = realDirs.get(dir);
  if (hit !== undefined) return hit;
  try {
    const r = realpathSync.native(dir);
    realDirs.set(dir, r);
    return r;
  } catch {
    return undefined;
  }
}

/** True when `rules` holds a rule for `tool` (the fast no before any file system call). */
export function hasRuleFor(rules: readonly string[], tool: string): boolean {
  return rules.some((r) => parsePattern(r)?.tool === tool);
}

/**
 * D-SEC-READ-MATCH-1: the first Read rule that covers `abs` by any name it is read through (resolvedForms), with the
 * relative rules read from each project dir and its real path. One shared check for the hook and the tools; null when
 * no rule covers it. Costs no file system call when `rules` holds no Read rule.
 */
export function readRuleHit(abs: string, rules: readonly string[], subject: Omit<DenySubject, "tool">): string | null {
  if (!hasRuleFor(rules, READ_TOOL)) return null;
  const s = readSubject(subject);
  for (const p of resolvedForms(abs)) {
    const hit = matchesAnyDenyPattern(p, rules as string[], s);
    if (hit !== null) return hit;
  }
  return null;
}

/** The Read subject readRuleHit matches with: each project dir and its real path. */
function readSubject(subject: Omit<DenySubject, "tool">): DenySubject {
  const bases = basesOf({ tool: READ_TOOL, ...subject });
  for (const b of [...bases]) {
    const r = realDir(b);
    if (r !== undefined && !bases.includes(r)) bases.push(r);
  }
  return { ...subject, tool: READ_TOOL, projectDirs: bases };
}

/**
 * D-SEC-SEARCH-LINK-1: readRuleHit for the paths a store holds text of (ctx_search and ctx_resume leave covered sources
 * out), one scan over many paths; null when `rules` hold no Read rule. The names are the ones readRuleHit reads, at less
 * cost per path: the subject (each project dir once, and its real path) is made once per dir list, a plain file is one
 * lstat with its folder's real path read once per scan, and a link or a missing path gets resolvedForms. A missing path may
 * sit under a link whose target was removed since the text was stored (alias.txt -> .env, then .env removed), and
 * resolvedForms reads a dangling link by its own name only: readlink still names that target, so the nearest such link
 * below `stopAt` is followed and the path under its target is checked the same way.
 */
export function storedRuleScan(rules: readonly string[]): ((abs: string, projectDirs: readonly string[], stopAt: string) => string | null) | null {
  if (!hasRuleFor(rules, READ_TOOL)) return null;
  const subjects = new Map<string, DenySubject>();
  const dirReals = new Map<string, string | null>();
  return (abs, projectDirs, stopAt) => {
    const key = projectDirs.join("\n");
    let s = subjects.get(key);
    if (s === undefined) {
      s = readSubject({ projectDirs: [...new Set(projectDirs)] });
      subjects.set(key, s);
    }
    const paths = [abs];
    for (let i = 0; i < paths.length && i < MAX_LINK_HOPS; i++) {
      const p = paths[i] as string;
      const st = lstatOrUndefined(p);
      const link = st?.isSymbolicLink() === true;
      const forms = st !== undefined && !link ? plainForms(p, dirReals) : resolvedForms(p);
      for (const f of forms) {
        const hit = matchesAnyDenyPattern(f, rules as string[], s);
        if (hit !== null) return hit;
      }
      const next = st === undefined ? danglingTarget(p, stopAt) : link && forms.length === 1 ? linkTarget(p) : undefined;
      if (next !== undefined && !paths.includes(next)) paths.push(next);
    }
    return null;
  };
}

function lstatOrUndefined(p: string): import("node:fs").Stats | undefined {
  try {
    return lstatSync(p, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}

/** A path that is no link: as written, and under its folder's real path (a linked folder above it). */
function plainForms(p: string, dirReals: Map<string, string | null>): string[] {
  const dir = dirname(p);
  let real = dirReals.get(dir);
  if (real === undefined) {
    try {
      real = realpathSync.native(dir);
    } catch {
      real = null;
    }
    dirReals.set(dir, real);
  }
  const full = real === null ? p : join(real, basename(p));
  return full === p ? [p] : [p, full];
}

/** The path under the target of the nearest link on a missing path, up to the first part that exists or `stopAt`. */
function danglingTarget(p: string, stopAt: string): string | undefined {
  for (let at = p; at !== stopAt && dirname(at) !== at; at = dirname(at)) {
    const st = lstatOrUndefined(at);
    if (st === undefined) continue;
    if (!st.isSymbolicLink()) return undefined; // a part that exists: the rest is a plain missing path
    const target = linkTarget(at);
    return target === undefined ? undefined : join(target, relative(at, p));
  }
  return undefined;
}

function linkTarget(link: string): string | undefined {
  try {
    return resolve(dirname(link), readlinkSync(link));
  } catch {
    return undefined;
  }
}

/**
 * impl/08 §4.2. First pattern (raw, as the user wrote it) whose glob matches `text`, or null.
 * Only `<subject.tool>(<glob>)` patterns take part; other tools' rules and bare names are skipped (v1 parity).
 * Bash (default, also used for ctx_execute / ctx_batch input, Q5): `text` is the command string.
 * Read: `text` is the resolved absolute path; V17 anchors `//`, `~/`, `./` apply (D-M3-E2-4).
 */
export function matchesAnyDenyPattern(text: string, patterns: string[], subject: DenySubject = BASH_SUBJECT): string | null {
  const read = subject.tool === READ_TOOL;
  // D-SEC-SHELL-1 (M2): macOS and Windows find a command by any letter case, so a command rule's first word folds there.
  const foldHead = !read && foldsCase(platformOf(subject));
  const t = foldHead ? lowerHead(text) : text;
  for (const pattern of patterns) {
    const p = parsePattern(pattern);
    if (p === null || p.tool !== subject.tool) continue;
    const hit = read ? matchPath(p.glob, text, subject) : matchCommand(foldHead ? (p.lowHead ??= lowerHead(p.glob)) : p.glob, t);
    if (hit) return pattern;
  }
  return null;
}

const WEBFETCH_TOOL = "WebFetch";
const DOMAIN_PREFIX = "domain:";
const SUBDOMAIN_MARK = "*.";

/**
 * D-SEC-WEBFETCH-1 (H4): the first `WebFetch(...)` rule of `patterns` that covers `url`, or null. `domain:host` is the host
 * and every subdomain (`domain:*.host` too), any letter case; any other glob is matched against the URL as written; the
 * bare name is every fetch. A URL that does not parse meets the globs only.
 */
export function webFetchRuleHit(url: string, patterns: readonly string[]): string | null {
  let host: string | null = null;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    host = null;
  }
  for (const pattern of patterns) {
    const p = parsePattern(pattern);
    if (p === null || p.tool !== WEBFETCH_TOOL) continue;
    if (p.glob.startsWith(DOMAIN_PREFIX)) {
      let want = p.glob.slice(DOMAIN_PREFIX.length).toLowerCase();
      if (want.startsWith(SUBDOMAIN_MARK)) want = want.slice(SUBDOMAIN_MARK.length);
      if (host !== null && want !== "" && (host === want || host.endsWith("." + want))) return pattern;
      continue;
    }
    if (matchCommand(p.glob, url)) return pattern;
  }
  return null;
}

/** The text with its first word (up to the first whitespace) in lower case. */
function lowerHead(text: string): string {
  let k = 0;
  while (k < text.length && !WHITESPACE.includes(text[k])) k++;
  const head = text.slice(0, k);
  const low = head.toLowerCase();
  return low === head ? text : low + text.slice(k);
}
