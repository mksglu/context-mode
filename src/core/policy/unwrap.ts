// impl/08 §3 (module enforcement): wrapper unwrapping. No regex (ADR-0008).
// sudo env time nice timeout command xargs nohup stdbuf builtin noglob, rtk proxy / bypass (step 1-2), bash -c / sh -c (step 3), $( ) backticks <( ) >( ) (step 4,
// DECISIONS-r9 P1). An unrecognized wrapper shape stays as-is. Recursion stops at MAX_NEST_DEPTH. Never throws.
import { MAX_NEST_DEPTH, SHELL_FAMILY } from "../contracts/constants.ts";
import type { SimpleCommand } from "../contracts/types.ts";
import { isAssignment, substitutions as substitutionsOf } from "./lexer.ts";
import { baseName, parseShell, writesFile } from "./parse.ts";

interface Wrapper {
  valueShorts: string;            // short options that take the next word as value when last in their cluster
  valueLongs: readonly string[];  // long options that take the next word as value
  assignments: boolean;           // NAME=val words are skipped (env, sudo)
  duration: boolean;              // a duration operand comes before the command (timeout)
  refuseShorts: string;           // any of these short options means "not a wrapped command" (command -v)
  subcommands: readonly string[]; // when set, the first word must be one of these (rtk proxy / rtk bypass, #1388)
}
const NONE = "";
const WRAPPERS: Readonly<Record<string, Wrapper>> = Object.freeze({
  sudo: { valueShorts: "ugpChDrtUTR", valueLongs: ["--user", "--group", "--prompt", "--chdir", "--host"], assignments: true, duration: false, refuseShorts: NONE, subcommands: [] },
  env: { valueShorts: "uCS", valueLongs: ["--unset", "--chdir", "--split-string"], assignments: true, duration: false, refuseShorts: NONE, subcommands: [] },
  time: { valueShorts: "fo", valueLongs: ["--format", "--output"], assignments: false, duration: false, refuseShorts: NONE, subcommands: [] },
  nice: { valueShorts: "n", valueLongs: ["--adjustment"], assignments: false, duration: false, refuseShorts: NONE, subcommands: [] },
  timeout: { valueShorts: "sk", valueLongs: ["--signal", "--kill-after"], assignments: false, duration: true, refuseShorts: NONE, subcommands: [] },
  command: { valueShorts: NONE, valueLongs: [], assignments: false, duration: false, refuseShorts: "vV", subcommands: [] },
  xargs: { valueShorts: "aEdILnPs", valueLongs: ["--arg-file", "--delimiter", "--max-args", "--max-procs", "--max-chars"], assignments: false, duration: false, refuseShorts: NONE, subcommands: [] },
  // #1388: rtk (rtk-ai/rtk) runs the inner command as-is under `proxy` / `bypass`; its other subcommands are rtk's own.
  rtk: { valueShorts: NONE, valueLongs: [], assignments: false, duration: false, refuseShorts: NONE, subcommands: ["proxy", "bypass"] },
  // D-SEC-WRAP-1: the other wrappers the Claude Code permission rules strip.
  nohup: { valueShorts: NONE, valueLongs: [], assignments: false, duration: false, refuseShorts: NONE, subcommands: [] },
  stdbuf: { valueShorts: "ioe", valueLongs: ["--input", "--output", "--error"], assignments: false, duration: false, refuseShorts: NONE, subcommands: [] },
  builtin: { valueShorts: NONE, valueLongs: [], assignments: false, duration: false, refuseShorts: NONE, subcommands: [] },
  noglob: { valueShorts: NONE, valueLongs: [], assignments: false, duration: false, refuseShorts: NONE, subcommands: [] },
  // D-SEC-SHELL-1 (M2): `exec [-cl] [-a name] cmd` runs cmd in place of the shell.
  exec: { valueShorts: "a", valueLongs: [], assignments: false, duration: false, refuseShorts: NONE, subcommands: [] },
});
const EVAL = "eval";
const SOURCE_WORDS: readonly string[] = ["source", "."];
// D-SEC-SHELL-1: runners that read a script from stdin when they get no script operand (a pipe, a heredoc, a here-string).
const STDIN_NAMES: readonly string[] = ["node", "bun", "deno", "ruby", "perl", "php", "pwsh", "powershell"];
const PYTHON_PREFIX = "python";
const STDIN_OPERANDS: readonly string[] = ["-", "/dev/stdin", "/dev/fd/0", "/proc/self/fd/0"];
const STDIN_SCRIPT_FLAG = "s"; // sh -s: the script comes from stdin
const FIND = "find";
const FIND_EXEC: readonly string[] = ["-exec", "-execdir", "-ok", "-okdir"];
const FIND_EXEC_END: readonly string[] = [";", "+"];
const GIT = "git";
const GIT_CONFIG_FLAG = "-c";
const GIT_ALIAS_PREFIX = "alias.";
const GIT_SHELL_MARK = "!";
// git config keys whose value git runs as a shell command (git-config(1)); credential.helper only with "!".
const GIT_COMMAND_KEYS: readonly string[] = ["core.sshcommand", "core.pager", "core.editor", "core.fsmonitor", "diff.external", "sequence.editor", "gpg.program", "pager.log", "pager.diff", "pager.show"];
const GIT_BANG_KEYS: readonly string[] = ["credential.helper"];
// One lookup per command name in expand(): most commands (echo, grep, ...) are none of these.
const KIND_SHELL = "shell";
const KIND_RUNNER = "runner";
const KIND_SOURCE = "source";
const KIND_EVAL = "eval";
const KIND_FIND = "find";
const KIND_GIT = "git";
const NAME_KIND: ReadonlyMap<string, string> = new Map([
  ...SHELL_FAMILY.map((n) => [n, KIND_SHELL] as const), // D-CDX-CAT-1: Codex runs the cmd as zsh -lc on macOS. D-SEC-SHELL-1: every shell of the -c family.
  ...STDIN_NAMES.map((n) => [n, KIND_RUNNER] as const),
  ...SOURCE_WORDS.map((n) => [n, KIND_SOURCE] as const),
  [EVAL, KIND_EVAL],
  [FIND, KIND_FIND],
  [GIT, KIND_GIT],
]);

function kindOf(name: string): string | undefined {
  return NAME_KIND.get(name) ?? (name.startsWith(PYTHON_PREFIX) ? KIND_RUNNER : undefined);
}
const SCRIPT_FLAG = "c";
const SHELL_LABEL_SUFFIX = " -c";
const SHELL_VALUE_OPTS: readonly string[] = ["-o", "+o", "-O", "+O"];
const OPT = "-";
const PLUS_OPT = "+";
const LONG_OPT = "--";
const DURATION_SUFFIXES = "smhd";
const DECIMAL = ".";

const isDigit = (c: string): boolean => c !== "" && c >= "0" && c <= "9";

function isDuration(s: string): boolean {
  if (s === "" || !isDigit(s.charAt(0))) return false;
  for (let k = 0; k < s.length; k++) {
    const c = s.charAt(k);
    if (isDigit(c) || c === DECIMAL) continue;
    return k === s.length - 1 && DURATION_SUFFIXES.includes(c);
  }
  return true;
}

/** The wrapped command's words (argv0 first), or null when this is not a recognized wrapper shape. */
function peel(w: Wrapper, args: readonly string[]): string[] | null {
  let k = 0;
  if (w.subcommands.length > 0) {
    if (args.length === 0 || !w.subcommands.includes(args[0])) return null;
    k = 1;
  }
  while (k < args.length) {
    const a = args[k];
    if (a === LONG_OPT) { k++; break; }
    if (w.assignments && isAssignment(a)) { k++; continue; }
    if (a.startsWith(LONG_OPT)) {
      k++;
      if (w.valueLongs.includes(a)) k++;
      continue;
    }
    if (a.startsWith(OPT) && a.length > OPT.length) {
      k++;
      for (const c of w.refuseShorts) if (a.includes(c)) return null;
      for (let j = OPT.length; j < a.length; j++) {
        if (!w.valueShorts.includes(a.charAt(j))) continue;
        if (j === a.length - 1) k++;
        break;
      }
      continue;
    }
    break;
  }
  if (w.duration) {
    if (k >= args.length || !isDuration(args[k])) return null;
    k++;
  }
  return k < args.length ? args.slice(k) : null;
}

/** `bash -c "<str>"` / `sh -lc '<str>'`: the script string, or null. */
function shellScript(args: readonly string[]): string | null {
  let script = false;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a.startsWith(LONG_OPT)) continue;
    if (a.startsWith(OPT) || a.startsWith(PLUS_OPT)) {
      if (a.includes(SCRIPT_FLAG)) script = true;
      if (SHELL_VALUE_OPTS.includes(a)) k++;
      continue;
    }
    return script ? a : null;
  }
  return null;
}

/** True when a shell or interpreter with these words reads its script from stdin: no operand, or "-" / /dev/stdin, or -s. */
function readsStdin(args: readonly string[], shell: boolean): boolean {
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === LONG_OPT) return k + 1 >= args.length || STDIN_OPERANDS.includes(args[k + 1]);
    if (STDIN_OPERANDS.includes(a)) return true;
    if (a.startsWith(LONG_OPT)) continue;
    if (a.startsWith(OPT) || a.startsWith(PLUS_OPT)) {
      if (shell && a.startsWith(OPT) && a.slice(OPT.length).includes(STDIN_SCRIPT_FLAG)) return true;
      if (SHELL_VALUE_OPTS.includes(a)) k++;
      continue;
    }
    return false; // a script file operand
  }
  return true;
}

/** `find ... -exec cmd args ;` (also -execdir, -ok, -okdir, `+`): each command find runs, as a SimpleCommand. */
function findExecs(args: readonly string[], from: SimpleCommand): SimpleCommand[] {
  const out: SimpleCommand[] = [];
  for (let k = 0; k < args.length; k++) {
    if (!FIND_EXEC.includes(args[k])) continue;
    const words: string[] = [];
    let j = k + 1;
    while (j < args.length && !FIND_EXEC_END.includes(args[j])) words.push(args[j++]);
    k = j;
    if (words.length === 0) continue;
    out.push(inherit({ argv0: baseName(words[0]), args: words.slice(1), redirectsToFile: false, endsInBoundedSink: from.endsInBoundedSink, raw: words.join(" ") }, from));
  }
  return out;
}

/** `git -c alias.x='!cmd'` and `git -c <command key>=cmd`: the shell scripts git would run. */
function gitScripts(args: readonly string[]): string[] {
  const out: string[] = [];
  for (let k = 0; k + 1 < args.length; k++) {
    if (args[k] !== GIT_CONFIG_FLAG) continue;
    const kv = args[k + 1];
    const eq = kv.indexOf("=");
    if (eq <= 0) continue;
    const key = kv.slice(0, eq).toLowerCase();
    const value = kv.slice(eq + 1);
    if ((key.startsWith(GIT_ALIAS_PREFIX) || GIT_BANG_KEYS.includes(key)) && value.startsWith(GIT_SHELL_MARK)) out.push(value.slice(GIT_SHELL_MARK.length));
    else if (GIT_COMMAND_KEYS.includes(key) && value !== "") out.push(value);
  }
  return out;
}

function inherit(inner: SimpleCommand, from: SimpleCommand): SimpleCommand {
  const c: SimpleCommand = { ...inner };
  if (c.insideConstruct === undefined && from.insideConstruct !== undefined) c.insideConstruct = from.insideConstruct;
  return c;
}

function expand(c: SimpleCommand, outer: readonly string[], depth: number, out: SimpleCommand[]): void {
  const by = [...outer];
  let argv0 = c.argv0;
  let args = c.args;
  let toFile = c.redirectsToFile;
  let levels: string[] | undefined;
  let stdin = false;
  let name: string;
  let kind: string | undefined;
  for (;;) {
    name = argv0.toLowerCase();
    kind = kindOf(name);
    if (kind === KIND_SHELL) {
      const script = shellScript(args);
      const r = script !== null && depth < MAX_NEST_DEPTH ? parseShell(script) : null;
      if (script === null && readsStdin(args, true)) stdin = true;
      if (r === null || !r.ok) break;
      for (const inner of r.commands) {
        const spliced = inherit(inner, c);
        spliced.redirectsToFile = inner.redirectsToFile || toFile;
        spliced.endsInBoundedSink = inner.endsInBoundedSink || c.endsInBoundedSink;
        expand(spliced, [...by, name + SHELL_LABEL_SUFFIX], depth + 1, out);
      }
      return;
    }
    // D-SEC-SHELL-1 (M2): `eval` runs its words, joined, as a script.
    if (kind === KIND_EVAL && args.length > 0 && depth < MAX_NEST_DEPTH) {
      const r = parseShell(args.join(" "));
      if (r.ok) {
        for (const inner of r.commands) expand(inherit(inner, c), [...by, EVAL], depth + 1, out);
        return;
      }
    }
    if (kind === KIND_RUNNER && readsStdin(args, false)) stdin = true;
    if (kind === KIND_SOURCE && args.length > 0 && STDIN_OPERANDS.includes(args[0])) stdin = true;
    const w = Object.hasOwn(WRAPPERS, name) ? WRAPPERS[name] : undefined;
    const rest = w === undefined ? null : peel(w, args);
    if (rest === null) break;
    (levels ??= []).push([argv0, ...args].join(" ")); // D-SEC-WRAP-1: each level, for the deny rules
    by.push(name);
    argv0 = baseName(rest[0]);
    args = rest.slice(1);
    toFile = toFile || writesFile(argv0, args);
  }
  const cmd: SimpleCommand = { ...c, argv0, args, redirectsToFile: toFile, wrappedBy: by };
  if (levels !== undefined) cmd.wrapperLevels = levels;
  if (stdin) cmd.readsStdin = true;
  out.push(cmd);
  if (depth >= MAX_NEST_DEPTH) return;
  // D-SEC-SHELL-1 (M2): the commands find runs for each file, and the shell commands git runs from -c keys.
  if (kind === KIND_FIND) for (const inner of findExecs(args, c)) expand(inner, [...by, FIND], depth + 1, out);
  if (kind === KIND_GIT) {
    for (const script of gitScripts(args)) {
      const r = parseShell(script);
      if (r.ok) for (const inner of r.commands) expand(inherit(inner, c), [...by, GIT], depth + 1, out);
    }
  }
  // impl/08 §3.1 step 4: substitutions in this command's own text run as their own commands.
  for (const s of substitutionsOf(c.raw)) {
    const r = parseShell(s.body);
    if (!r.ok) continue;
    for (const inner of r.commands) expand(inherit(inner, c), [...outer, s.wrapper], depth + 1, out);
  }
}

/** impl/08 §3.1. Never throws. */
export function unwrap(commands: SimpleCommand[]): SimpleCommand[] {
  const out: SimpleCommand[] = [];
  for (const c of commands) expand(c, [], 0, out);
  return out;
}
