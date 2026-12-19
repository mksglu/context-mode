// impl/08 §4 (module enforcement): the user's own deny rules. DECISIONS-r9 E2 (fail-closed signal), V17
// (Read glob anchors). DEVIATIONS D-M3-E2-1..4. No regex: patterns are walked by a hand-written glob matcher.
// D-CI-PERF-3: node:fs through getBuiltinModule; a static ESM import of node:fs also loads fs/promises, readline and streams.
const { readFileSync } = process.getBuiltinModule("node:fs") as typeof import("node:fs");
import { isAbsolute, join, relative, sep } from "node:path";
import type { AgentId } from "../contracts/agents.ts";
import { CLAUDE_CONFIG_DIR_ENV } from "../contracts/constants.ts";
import { claudeDirOf, homeDirOf } from "../project/config-dir.ts";
import { hostText } from "../ops/host-text.ts";

// Host file names, not tunable values (same rule as index/walk.ts GITIGNORE). D-M3-E2-2.
const CLAUDE_DIR = ".claude";
const LOCAL_SETTINGS = "settings.local.json";
const SETTINGS = "settings.json";

const BASH_TOOL = "Bash";
const READ_TOOL = "Read";
const PREFIX_RULE = ":*";     // Bash(cmd:*) = cmd alone, or cmd + whitespace + anything
const ABS_ANCHOR = "//";      // Read(//abs/**): absolute path, any root
const HOME_ANCHOR = "~/";     // Read(~/x/**): $HOME + "/x/**"
const PROJECT_ANCHOR = "./";  // Read(./x/**): path relative to projectDir only
const PARENT = "..";
const WHITESPACE = " \t\n\r";

/** What a deny pattern is tested against. Bash: the raw command text. Read: the resolved absolute path. */
export interface DenySubject { tool: string; projectDir?: string; }
const BASH_SUBJECT: DenySubject = Object.freeze({ tool: BASH_TOOL });

/** Deny-config files for an agent, project first, then user. Only claude-code documents one (D-M3-E2-1). */
function denyFiles(projectDir: string, agent: AgentId, env: NodeJS.ProcessEnv): string[] {
  if (agent !== "claude-code") return [];
  // D-M3-F-8: the homeDirOf rule (D-M1-T3-1, D-WIN-HOME-2: USERPROFILE first on win32, HOME first on POSIX).
  const home = homeDirOf(env);
  const cfg = env[CLAUDE_CONFIG_DIR_ENV];
  const userDir = cfg !== undefined && cfg !== "" ? cfg : home === null ? null : claudeDirOf(env, home);
  const project = [join(projectDir, CLAUDE_DIR, LOCAL_SETTINGS), join(projectDir, CLAUDE_DIR, SETTINGS)];
  return userDir === null ? project : [...project, join(userDir, SETTINGS)];
}

type FileDeny = { kind: "absent" } | { kind: "bad" } | { kind: "ok"; deny: string[]; ask: string[] };

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function readOne(file: string): FileDeny {
  let text: string;
  try {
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
 * impl/08 §4.1. Raw deny patterns, project files first, then the user file, unchanged.
 * [] when no deny-config file exists; null when files are present and none can be read or parsed (E2: decide.ts
 * denies every PreToolUse under REQUIRE_SECURITY_ENV="1", else treats null as []). A file that does not parse while
 * another one does is skipped (D-1470-SETTINGS-SKIP-1).
 */
export function readUserDeny(projectDir: string, agent: AgentId, env: NodeJS.ProcessEnv = process.env): string[] | null {
  return readUserRules(projectDir, agent, env)?.deny ?? null;
}

/** D-1465-CC-ASK-1: permissions.deny and permissions.ask in one read, same files, same order; null as readUserDeny. */
export function readUserRules(projectDir: string, agent: AgentId, env: NodeJS.ProcessEnv = process.env): { deny: string[]; ask: string[] } | null {
  const all = readAll(projectDir, agent, env);
  return all.bad.length > 0 && !all.read ? null : { deny: all.deny, ask: all.ask };
}

/**
 * D-1470-SETTINGS-SKIP-1: each settings file on its own, as Claude Code reads them. A present file that does not parse
 * (or has the wrong shape) is skipped and named in `bad`; the rules of the files that parse still apply. `read`: at
 * least one present file parsed.
 */
function readAll(projectDir: string, agent: AgentId, env: NodeJS.ProcessEnv): { deny: string[]; ask: string[]; bad: string[]; read: boolean } {
  const deny: string[] = [];
  const ask: string[] = [];
  const bad: string[] = [];
  let read = false;
  for (const file of denyFiles(projectDir, agent, env)) {
    const r = readOne(file);
    if (r.kind === "bad") bad.push(file);
    if (r.kind === "ok") {
      read = true;
      deny.push(...r.deny);
      ask.push(...r.ask);
    }
  }
  return { deny, ask, bad, read };
}

/** D-1470-SETTINGS-SKIP-1, for ctx_doctor D10: the present settings files whose rules are skipped, and whether another file parsed. */
export function skippedRuleFiles(projectDir: string, agent: AgentId, env: NodeJS.ProcessEnv): { bad: string[]; othersApply: boolean } {
  const all = readAll(projectDir, agent, env);
  return { bad: all.bad, othersApply: all.read };
}

// ---- glob matcher (no regex) ----

type GlobTok = { t: "lit"; c: string } | { t: "any1" } | { t: "star" } | { t: "globstar" } | { t: "globstarDir" };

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

function parsePattern(pattern: string): { tool: string; glob: string } | null {
  const open = pattern.indexOf("(");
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
export function codeTextHit(text: string, patterns: string[]): string | null {
  const hit = codeTextHitIn(text, patterns);
  if (hit !== null) return hit;
  // D-SEC-ARGV-1: only a rule with a space can need the argv reading, and only when its first word is in the code.
  const spaced = patterns.filter((pattern) => {
    const p = parsePattern(pattern);
    if (p === null || p.tool !== BASH_TOOL) return false;
    const space = p.glob.indexOf(" ");
    return space > 0 && text.includes(p.glob.slice(0, space));
  });
  if (spaced.length === 0) return null;
  const joined = argvJoined(text);
  return joined === text ? null : codeTextHitIn(joined, spaced);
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

function codeTextHitIn(text: string, patterns: string[]): string | null {
  let prefixEnds: Uint8Array | null = null;
  let exactEnds: Uint8Array | null = null;
  for (const pattern of patterns) {
    const p = parsePattern(pattern);
    if (p === null || p.tool !== BASH_TOOL || !literalsPresent(p.glob, text)) continue;
    const prefix = p.glob.endsWith(PREFIX_RULE);
    const ends = prefix ? (prefixEnds ??= codeEnds(text, true)) : (exactEnds ??= codeEnds(text, false));
    const body = prefix ? p.glob.slice(0, p.glob.length - PREFIX_RULE.length) : p.glob;
    const starts = matchStarts(tokenize(body, false), text, false, ends);
    for (let j = 0; j <= text.length; j++) {
      if (starts[j] === 1 && (j === 0 || !isCodeWord(text[j - 1]))) return pattern;
    }
  }
  return null;
}

const DRIVE_PREFIX = /^[A-Za-z]:(?=\/)/;

function toSlash(p: string): string {
  return sep === "/" ? p : p.split(sep).join("/");
}

const DIR_ALL = "/**";
const ANY_DIR = "**/";

/**
 * D-SEC-READ-RULES-1: a `path` or `./path` Read rule as Claude Code reads it (docs "How path patterns match"): gitignore
 * under the current directory. A `path` rule with no slash (`.env`, `*.pem`) matches at any depth, and so does a
 * deny or ask `dir/**`; any other shape is anchored at the directory. A rule that matches a directory matches the files
 * under it, so the path and each of its parent directories are tried.
 */
function relativeRuleHit(glob: string, absPath: string, projectDir: string | undefined): boolean {
  if (projectDir === undefined) return false;
  const rel = relative(projectDir, absPath);
  if (rel === "" || rel === PARENT || rel.startsWith(PARENT + sep) || isAbsolute(rel)) return false;
  const anchored = glob.startsWith(PROJECT_ANCHOR);
  let g = anchored ? glob.slice(PROJECT_ANCHOR.length) : glob;
  while (g.endsWith("/")) g = g.slice(0, g.length - 1);
  if (g === "") return false;
  const slash = g.indexOf("/");
  const floating = !anchored && (slash === -1 || (g.endsWith(DIR_ALL) && slash === g.length - DIR_ALL.length));
  const full = floating && !g.startsWith(ANY_DIR) ? ANY_DIR + g : g;
  let cand = toSlash(rel);
  for (;;) {
    if (globMatch(full, cand, true)) return true;
    const up = cand.lastIndexOf("/");
    if (up <= 0) return false;
    cand = cand.slice(0, up);
  }
}

// DECISIONS-r9 V17 anchors; any other pattern is matched against the absolute path as written (D-M3-E2-3), and a
// `path` rule also as Claude Code reads it, relative to the current directory (D-SEC-READ-RULES-1).
function matchPath(glob: string, absPath: string, projectDir: string | undefined): boolean {
  if (glob.startsWith(PROJECT_ANCHOR)) return relativeRuleHit(glob, absPath, projectDir);
  const target = toSlash(absPath);
  // Windows: the glob may be written with backslashes (v1 deny-policy rows); the target is already slashed.
  if (glob.startsWith(ABS_ANCHOR)) {
    const g = toSlash(glob.slice(ABS_ANCHOR.length - "/".length));
    // Windows: "//tmp/x" is drive-less; resolve() put the current drive in front of the target.
    return globMatch(g, target, true) || globMatch(g, target.replace(DRIVE_PREFIX, ""), true);
  }
  if (glob.startsWith(HOME_ANCHOR)) {
    const home = homeDirOf(process.env);
    return home !== null && globMatch(toSlash(home) + glob.slice(HOME_ANCHOR.length - "/".length), target, true);
  }
  return globMatch(toSlash(glob), target, true) || (!glob.startsWith("/") && relativeRuleHit(glob, absPath, projectDir));
}

/**
 * impl/08 §4.2. First pattern (raw, as the user wrote it) whose glob matches `text`, or null.
 * Only `<subject.tool>(<glob>)` patterns take part; other tools' rules and bare names are skipped (v1 parity).
 * Bash (default, also used for ctx_execute / ctx_batch input, Q5): `text` is the command string.
 * Read: `text` is the resolved absolute path; V17 anchors `//`, `~/`, `./` apply (D-M3-E2-4).
 */
export function matchesAnyDenyPattern(text: string, patterns: string[], subject: DenySubject = BASH_SUBJECT): string | null {
  for (const pattern of patterns) {
    const p = parsePattern(pattern);
    if (p === null || p.tool !== subject.tool) continue;
    const hit = subject.tool === READ_TOOL ? matchPath(p.glob, text, subject.projectDir) : matchCommand(p.glob, text);
    if (hit) return pattern;
  }
  return null;
}
