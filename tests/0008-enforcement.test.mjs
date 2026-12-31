// ADR-0001 / ADR-0008 / PRD-v2 section 10 / GP3: the enforcement rewrite, deny policy and routing.
// Area: 0008-enforcement (docs/architecture/TEST-LAYOUT.md).
// Merged by ADR-0024 from 9 files (see docs/architecture/TEST-LAYOUT.md). One describe block per old file; test names are unchanged.
// Serial blocks (decide, user-deny, routing) set process.env; the pure blocks run concurrently.

import { after, before, describe, test } from "node:test";
import { CONC } from "./_lib/concurrency.mjs";
import assert from "node:assert/strict";
import { dequote, isAssignment, lex, scan, substitutions } from "../src/core/policy/lexer.ts";
import { parseShell } from "../src/core/policy/parse.ts";
import { MAX_NEST_DEPTH, OUTPUT_CAP, PARSE_ERROR_DENY_LINE, POLICY_UNREADABLE_LINE, READ_DENY_FIXED_CAP, REQUIRE_SECURITY_ENV, USER_DENY_REASON_PREFIX, prefixToolNames } from "../src/core/contracts/constants.ts";
import { unwrap } from "../src/core/policy/unwrap.ts";
import { psDump, psWords } from "../src/core/policy/powershell.ts";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { READ_DENY_MESSAGE, READ_DENY_RANGE_MESSAGE, READ_DENY_RANGE_TEMPLATE, READ_DENY_TEMPLATE } from "../src/core/policy/read-deny.ts";
import { lintHookText } from "../build/prompt-lint.mjs";
import { buildMatcher } from "../build/manifests.ts";
import { getAdapter } from "../src/adapters/table.ts";
import { decide, denyMessage } from "../src/core/policy/decide.ts";
import { failureOutput } from "../src/core/hooks/fallback.ts";
import { isOwnFile } from "../src/core/policy/own-file.ts";
import { decode as decodeCodex } from "../src/adapters/codex.ts";
import { decode as decodeQwen } from "../src/adapters/qwen.ts";
import { decode as decodeKiro } from "../src/adapters/kiro.ts";
import { decode as decodeGemini } from "../src/adapters/gemini.ts";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import * as userDenyModule from "../src/core/policy/user-deny.ts";
import { matchesAnyDenyPattern, readUserDeny, readUserRules } from "../src/core/policy/user-deny.ts";
import { resolveProject } from "../src/core/project/resolve.ts";
import { execFileSync } from "node:child_process";
import { AGENT_IDS } from "../src/core/contracts/agents.ts";
import { handleHook } from "../src/core/hooks/dispatch.ts";
import { ctxIndex } from "../src/core/tools/index.ts";
import { ctxSearch } from "../src/core/tools/search.ts";

describe("ADR-0008 lexer", { concurrency: CONC }, () => {
  // Unit tests for src/core/policy/lexer.ts (impl/08 §1, DECISIONS-r9 P1, P3, E1).

  const kinds = (cmd) => lex(cmd).map((t) => `${t.kind}:${t.text}`);

  test("plain words and flags are word tokens with source offsets", () => {
    const t = lex("curl -sL https://x.io/f");
    assert.deepEqual(t.map((x) => x.text), ["curl", "-sL", "https://x.io/f"]);
    assert.ok(t.every((x) => x.kind === "word"));
    assert.deepEqual([t[1].start, t[1].end], [5, 8]);
  });

  test("ops: && || ; | ( ) longest match first", () => {
    assert.deepEqual(kinds("a&&b||c;d|e"), ["word:a", "op:&&", "word:b", "op:||", "word:c", "op:;", "word:d", "op:|", "word:e"]);
    assert.deepEqual(kinds("( a )"), ["op:(", "word:a", "op:)"]);
    assert.deepEqual(kinds("a & b"), ["word:a", "op:&", "word:b"]);
  });

  test("io: > >> < 2> 2>&1 &> << <<- <<<", () => {
    assert.deepEqual(kinds("a > f >> g < h 2> e 2>&1 &> x"),
      ["word:a", "io:>", "word:f", "io:>>", "word:g", "io:<", "word:h", "io:2>", "word:e", "io:2>&1", "io:&>", "word:x"]);
    assert.deepEqual(kinds("grep x <<< hi"), ["word:grep", "word:x", "io:<<<", "word:hi"]);
  });

  test("quotes: quoted text stays one word, never ops (P3)", () => {
    assert.deepEqual(kinds(`git log --grep="curl && wget"`), [`word:git`, `word:log`, `word:--grep="curl && wget"`]);
    assert.deepEqual(kinds(`echo 'a; [[ b'`), [`word:echo`, `word:'a; [[ b'`]);
    assert.deepEqual(kinds(`echo "curl \\"https://x.io/a.json\\""`), [`word:echo`, `word:"curl \\"https://x.io/a.json\\""`]);
  });

  test("nested quote stack: $( ) inside double quotes pops back to the double quote", () => {
    assert.deepEqual(kinds(`echo "$(echo "a b")" c`), [`word:echo`, `word:"$(echo "a b")"`, `word:c`]);
  });

  test("$( ) and backticks alone are one unhandled token", () => {
    assert.deepEqual(kinds("echo $(curl -s x | wc) `id`"), ["word:echo", "unhandled:$(curl -s x | wc)", "unhandled:`id`"]);
    assert.deepEqual(kinds("echo $((1+1))"), ["word:echo", "unhandled:$((1+1))"]);
  });

  test("[[ ]] and (( )) are unhandled spans (P1)", () => {
    assert.deepEqual(kinds("[[ -f a.txt && -n $x ]] && echo ok"), ["unhandled:[[ -f a.txt && -n $x ]]", "op:&&", "word:echo", "word:ok"]);
    assert.deepEqual(kinds("(( i > 3 )); echo"), ["unhandled:(( i > 3 ))", "op:;", "word:echo"]);
  });

  test("process substitution is an unhandled span", () => {
    assert.deepEqual(kinds("diff <(curl -s x) >(cat)"), ["word:diff", "unhandled:<(curl -s x)", "unhandled:>(cat)"]);
  });

  test("case and function words stay plain words; coproc and select too", () => {
    assert.deepEqual(kinds("f() { a; }"), ["word:f", "op:(", "op:)", "word:{", "word:a", "op:;", "word:}"]);
    assert.deepEqual(kinds("case $1 in x) a;; esac"), ["word:case", "word:$1", "word:in", "word:x", "op:)", "word:a", "op:;;", "word:esac"]);
    assert.deepEqual(kinds("coproc x"), ["word:coproc", "word:x"]);
  });

  test("E1: unquoted LF / CR / CRLF is an op ;", () => {
    assert.deepEqual(kinds("pwd\nrm -rf /tmp/x"), ["word:pwd", "op:;", "word:rm", "word:-rf", "word:/tmp/x"]);
    assert.deepEqual(kinds("a\rb\r\nc"), ["word:a", "op:;", "word:b", "op:;", "word:c"]);
    assert.deepEqual(kinds(`echo "a\nb"`), [`word:echo`, `word:"a\nb"`]);
  });

  test("E1: backslash-LF is a line continuation, no token", () => {
    assert.deepEqual(kinds("npm run build \\\n  --silent"), ["word:npm", "word:run", "word:build", "word:--silent"]);
  });

  test("heredoc body is one unhandled token after the newline op", () => {
    const s = scan("cat <<EOF\ncurl -s https://x.io\nEOF\necho done");
    assert.deepEqual(s.tokens.map((t) => `${t.kind}:${t.text}`),
      ["word:cat", "io:<<", "word:EOF", "op:;", "unhandled:curl -s https://x.io\nEOF\n", "word:echo", "word:done"]);
    assert.deepEqual(s.heredocBodies, [4]);
    assert.equal(s.end, "complete");
  });

  test("heredoc <<- strips whitespace around the tag; quoted tag", () => {
    assert.equal(scan("cat <<-'END'\n\tx\n\tEND\n").end, "complete");
    assert.equal(scan("cat <<\"END\"\nx\nEND").end, "complete");
  });

  test("unterminated quote / heredoc consume to end, never throw", () => {
    const q = scan(`echo "unterminated`);
    assert.equal(q.end, "unterminated-quote");
    assert.deepEqual(q.tokens.map((t) => t.text), ["echo", `"unterminated`]);
    assert.equal(scan("echo 'x").end, "unterminated-quote");
    assert.equal(scan("cat <<EOF\nbody").end, "unterminated-heredoc");
    assert.equal(scan("cat <<EOF").end, "unterminated-heredoc");
  });

  test("heredoc inside $( ) inside double quotes: apostrophes in the body are not quotes", () => {
    const s = scan(`git commit -m "$(cat <<'EOF'\nit's done\nEOF\n)"`);
    assert.equal(s.end, "complete");
    assert.equal(s.tokens.length, 4);
  });

  test("comments are skipped at word start only", () => {
    assert.deepEqual(kinds("echo a # curl don't\nls"), ["word:echo", "word:a", "op:;", "word:ls"]);
    assert.deepEqual(kinds("echo a#b"), ["word:echo", "word:a#b"]);
  });

  test("lexer never throws on odd input", () => {
    for (const s of ["", "\\", "$(", "`", "[[", "((", "<<", "'", '"', "a\\", ")(", "<(", "<<-", "&>", "${a b}"]) lex(s);
  });

  test("dequote strips quote characters and escapes", () => {
    assert.equal(dequote(`"curl"`), "curl");
    assert.equal(dequote(`'a b'c\\ d`), "a bc d");
    assert.equal(dequote(`"a \\"b\\" \\$x"`), `a "b" $x`);
  });

  test("substitutions finds $( ), backticks, <( ) outside single quotes; skips $(( ))", () => {
    assert.deepEqual(substitutions(`echo "$(curl -s x)" '$(no)' \`id\` $((1+1)) <(a) >(b)`), [
      { wrapper: "$()", body: "curl -s x" },
      { wrapper: "`", body: "id" },
      { wrapper: "<()", body: "a" },
      { wrapper: ">()", body: "b" },
    ]);
    assert.deepEqual(substitutions(`echo "<(x)"`), []);
  });

  test("isAssignment: NAME=val only", () => {
    assert.equal(isAssignment("FOO=1"), true);
    assert.equal(isAssignment("_a1=x y"), true);
    assert.equal(isAssignment("1A=x"), false);
    assert.equal(isAssignment("--a=b"), false);
    assert.equal(isAssignment("curl"), false);
  });
});

describe("ADR-0008 command parse", { concurrency: CONC }, () => {
  // Unit tests for src/core/policy/parse.ts (impl/08 §2, DECISIONS-r9 P1-P4, E1; DEVIATIONS D-M3-E1-1..5).

  function cmds(cmd) {
    const r = parseShell(cmd);
    assert.equal(r.ok, true, `parse failed: ${JSON.stringify(r)}`);
    return r.commands;
  }
  const names = (cmd) => cmds(cmd).map((c) => c.argv0);
  const one = (cmd) => {
    const c = cmds(cmd);
    assert.equal(c.length, 1, JSON.stringify(c));
    return c[0];
  };
  const err = (cmd) => {
    const r = parseShell(cmd);
    assert.equal(r.ok, false, JSON.stringify(r));
    return r.construct;
  };

  test("simple command: argv0, args, raw, flags", () => {
    assert.deepEqual(one("curl -s https://x.io/a.json"), {
      argv0: "curl", args: ["-s", "https://x.io/a.json"], redirectsToFile: false, endsInBoundedSink: false,
      raw: "curl -s https://x.io/a.json",
    });
  });

  test("chain split on && || ; & and newline", () => {
    assert.deepEqual(names("npm ci && curl -s https://x.io/a.json && npm test"), ["npm", "curl", "npm"]);
    assert.deepEqual(names("a || b; c & d"), ["a", "b", "c", "d"]);
    assert.deepEqual(names("pwd\nrm -rf /tmp/x"), ["pwd", "rm"]);
    assert.deepEqual(cmds("pwd\ncurl -s https://x.io/a.json").map((c) => c.raw), ["pwd", "curl -s https://x.io/a.json"]);
  });

  test("E1: backslash-newline joins one command", () => {
    assert.deepEqual(one("npm run build \\\n  --silent").args, ["run", "build", "--silent"]);
  });

  test("argv0 strips quotes and the directory part", () => {
    assert.equal(one(`"curl" -s x`).argv0, "curl");
    assert.equal(one("/usr/bin/curl -s x").argv0, "curl");
    assert.equal(one("./gradlew build").argv0, "gradlew");
    assert.deepEqual(one(`git log --grep="curl"`).args, ["log", "--grep=curl"]);
  });

  test("redirectsToFile: > >> &> to a real file; not to stdout aliases or 2>", () => {
    assert.equal(one("curl -s x > out.json").redirectsToFile, true);
    assert.equal(one("curl -s x >> out.json").redirectsToFile, true);
    assert.equal(one("curl -s x &> log").redirectsToFile, true);
    assert.equal(one("curl -s x 1> f").redirectsToFile, true);
    assert.equal(one("curl -s x > /dev/null").redirectsToFile, true);
    assert.equal(one("curl -s x > /dev/stdout").redirectsToFile, false);
    assert.equal(one("curl -s x > -").redirectsToFile, false);
    assert.equal(one("curl -s x 2> err.log").redirectsToFile, false);
    assert.equal(one("curl -s x 2>&1").redirectsToFile, false);
  });

  test("redirectsToFile: curl -o / wget -O, incl. clusters and --opt=value", () => {
    assert.equal(one("curl -sL -o out.bin https://x.io/f").redirectsToFile, true);
    assert.equal(one("curl -sLo out.bin https://x.io/f").redirectsToFile, true);
    assert.equal(one("curl --output out.bin x").redirectsToFile, true);
    assert.equal(one("curl --output=out.bin x").redirectsToFile, true);
    assert.equal(one("curl -o - x").redirectsToFile, false);
    assert.equal(one("curl -o /dev/stdout x").redirectsToFile, false);
    assert.equal(one("wget -qO f.zip x").redirectsToFile, true);
    assert.equal(one("wget --output-document f x").redirectsToFile, true);
    assert.equal(one("wget -O - x").redirectsToFile, false);
    assert.equal(one("echo -o f").redirectsToFile, false);
  });

  test("group / subshell redirect marks every command inside", () => {
    assert.deepEqual(cmds("{ curl -s x; echo; } > f").map((c) => c.redirectsToFile), [true, true]);
    assert.deepEqual(cmds("( curl -s x ) 2> f").map((c) => c.redirectsToFile), [false]);
  });

  test("endsInBoundedSink: head -c N (N <= OUTPUT_CAP), wc, grep -c, jq whitelist", () => {
    const sink = (cmd) => cmds(cmd).map((c) => c.endsInBoundedSink);
    assert.deepEqual(sink("curl -s https://x.io | head -c 200"), [true, true]);
    assert.deepEqual(sink("curl -s x | head -c200"), [true, true]);
    assert.deepEqual(sink(`curl -s x | head -c ${OUTPUT_CAP + 1}`), [false, false]);
    assert.deepEqual(sink("curl -s x | head -n 5"), [false, false]);
    assert.deepEqual(sink("curl -s x | wc -l"), [true, true]);
    assert.deepEqual(sink("curl -s x | grep -c foo"), [true, true]);
    assert.deepEqual(sink("curl -s x | grep -ic foo"), [true, true]);
    assert.deepEqual(sink("curl -s x | grep foo"), [false, false]);
    assert.deepEqual(sink("curl -s x | wc -l | cat"), [false, false, false]);
    assert.deepEqual(sink("curl -s x | wc; curl -s y"), [true, true, false]);
    assert.deepEqual(sink("( curl -s x ) | wc"), [true, true]);
  });

  test("jq filter whitelist (§2.4)", () => {
    const ok = (f) => cmds(`curl -s x | jq ${f}`)[0].endsInBoundedSink;
    assert.equal(ok("'.data'"), true);
    assert.equal(ok("."), true);
    assert.equal(ok("-r .a.b_c.d1"), true);
    assert.equal(ok("'length'"), true);
    assert.equal(ok("'.items | length'"), true);
    assert.equal(ok("'.items|length'"), true);
    assert.equal(ok("'map(.x)'"), false);
    assert.equal(ok("'.[]'"), false);
    assert.equal(ok("'.a | keys'"), false);
    assert.equal(ok("'.a | length | length'"), false);
    assert.equal(ok("--arg a b .x"), false);
    assert.equal(ok(".x file.json"), false);
  });

  test("heredoc body is never a command (#1221)", () => {
    assert.deepEqual(names("cat <<EOF\nsome curl text\nEOF"), ["cat"]);
    assert.deepEqual(names("cat <<'EOF' > f.txt\ncurl -s x\nEOF\nls"), ["cat", "ls"]);
    assert.equal(one("cat <<EOF > f.txt\nx\nEOF").redirectsToFile, true);
  });

  test("quoted text is never a command (P3)", () => {
    assert.deepEqual(names(`echo "curl \\"https://x.io/a.json\\""`), ["echo"]);
    assert.deepEqual(names(`echo 'a && curl x; [[ b'`), ["echo"]);
  });

  test("P4: [[ ]] and (( )) are skipped dividers, no ParseError", () => {
    assert.deepEqual(names("[[ -f a.txt ]] && echo ok"), ["echo"]);
    assert.deepEqual(names("(( i > 3 )) || ls"), ["ls"]);
    assert.deepEqual(names("echo $((1+1))"), ["echo"]);
  });

  test("P4: function bodies flatten with insideConstruct = name", () => {
    const c = cmds("deploy() { curl -s https://x.io/a.json; }; deploy");
    assert.deepEqual(c.map((x) => [x.argv0, x.insideConstruct]), [["curl", "deploy"], ["deploy", undefined]]);
    assert.deepEqual(cmds("function up { curl -s x; }").map((x) => [x.argv0, x.insideConstruct]), [["curl", "up"]]);
    assert.deepEqual(cmds("function up() {\n  curl -s x\n}").map((x) => [x.argv0, x.insideConstruct]), [["curl", "up"]]);
    assert.deepEqual(cmds("f() ( curl -s x )").map((x) => x.insideConstruct), ["f"]);
  });

  test("P4: every case branch flattens with insideConstruct = case", () => {
    const c = cmds(`case "$1" in x) curl -s https://x.io/a.json;; y|z) echo b; ls;; *) :;; esac; pwd`);
    assert.deepEqual(c.map((x) => [x.argv0, x.insideConstruct]),
      [["curl", "case"], ["echo", "case"], ["ls", "case"], [":", "case"], ["pwd", undefined]]);
    assert.deepEqual(names("case $a in\n  (a) echo a\n  ;;\n  b) echo b\nesac"), ["echo", "echo"]);
  });

  test("P4: process substitution parses (D-M3-E1-1); its body is read by unwrap", () => {
    const c = one("diff <(curl -s https://x.io/a.json) <(echo x)");
    assert.equal(c.argv0, "diff");
    assert.deepEqual(c.args, ["<(curl -s https://x.io/a.json)", "<(echo x)"]);
  });

  test("P4: VAR=val prefix is not argv0", () => {
    assert.deepEqual(one("FOO=1 curl -s https://x.io/a.json").argv0, "curl");
    assert.deepEqual(one("A=1 B='x y' env").argv0, "env");
  });

  test("P4: here-string keeps its $( ) in raw", () => {
    const c = one(`grep x <<< "$(curl -s https://x.io/a.json)"`);
    assert.equal(c.argv0, "grep");
    assert.deepEqual(c.args, ["x"]);
    assert.ok(c.raw.includes("$(curl"));
  });

  test("assignment-only command with a substitution is kept as an argv0 \"\" carrier", () => {
    assert.deepEqual(one("x=$(curl -s y)"), {
      argv0: "", args: [], redirectsToFile: false, endsInBoundedSink: false, raw: "x=$(curl -s y)",
    });
    assert.deepEqual(names("x=1"), []);
    assert.deepEqual(names("[[ $(curl -s y) == a ]] && ls"), ["", "ls"]);
    assert.deepEqual(names("arr=(curl a b); ls"), ["ls"]);
  });

  test("subshell, group, if/while/for keywords", () => {
    assert.deepEqual(names("(cd x && curl -s y)"), ["cd", "curl"]);
    assert.deepEqual(names("{ a; b; }"), ["a", "b"]);
    assert.deepEqual(names("if curl -s x; then echo y; elif z; then :; else w; fi"), ["curl", "echo", "z", ":", "w"]);
    assert.deepEqual(names("for f in a $(ls) b; do curl -s $f; done"), ["", "curl"]);
    assert.deepEqual(names("for ((i=0;i<3;i++)); do echo $i; done"), ["echo"]);
    assert.deepEqual(names("while read l; do echo $l; done < f"), ["read", "echo"]);
    assert.deepEqual(names("! grep -q x f"), ["grep"]);
  });

  test("P2: the six ParseError codes", () => {
    assert.equal(err(`echo "unterminated`), "unterminated-quote");
    assert.equal(err(`echo it's`), "unterminated-quote");
    assert.equal(err("cat <<EOF\nbody"), "unterminated-heredoc");
    assert.equal(err("coproc nc -l 80"), "coproc");
    assert.equal(err("select x in a b; do echo $x; done"), "select");
    assert.equal(err("ls && " + "( ".repeat(MAX_NEST_DEPTH + 1) + "ls" + " )".repeat(MAX_NEST_DEPTH + 1)), "nesting-too-deep");
    assert.equal(err("{ ".repeat(MAX_NEST_DEPTH + 1) + "ls;" + " }".repeat(MAX_NEST_DEPTH + 1)), "nesting-too-deep");
    assert.equal(err("echo " + "$(".repeat(MAX_NEST_DEPTH + 1) + "x" + ")".repeat(MAX_NEST_DEPTH + 1)), "nesting-too-deep");
  });

  test("nesting at exactly MAX_NEST_DEPTH parses", () => {
    assert.deepEqual(names("( ".repeat(MAX_NEST_DEPTH) + "ls" + " )".repeat(MAX_NEST_DEPTH)), ["ls"]);
  });

  test("ParseError is never [[, ((, case, function, $( ) or backticks", () => {
    for (const s of ["[[ a ]]", "(( 1 ))", "case a in esac", "f() { :; }", "echo $(ls)", "echo `ls`", "diff <(a) >(b)"]) {
      assert.equal(parseShell(s).ok, true, s);
    }
  });

  test("parseShell never throws on odd input", () => {
    for (const s of ["", ";", "|", "&&", ")", "}", "esac", ";;", "(", "{", "case", "case x", "case x in", "f()", "function",
      "> f", "2>&1", "<<", "a |", "if", "for", "for x in", "$(", "`", "[[", "((", "a\\", "\n\n", "f() {", "x=(",
      "echo $(case x in a) b;; esac)", "a; ) b"]) {
      parseShell(s);
    }
  });

  test("D-CDX-CAT-1: pipesOut marks a command whose stdout feeds the next pipeline command", () => {
    const out = (cmd) => cmds(cmd).map((c) => c.pipesOut === true);
    assert.deepEqual(out("cat a | grep x"), [true, false]);
    assert.deepEqual(out("cat a | grep x | wc -l"), [true, true, false]);
    assert.deepEqual(out("cat a; grep x b"), [false, false]);
    assert.deepEqual(out("cat a && ls | wc"), [false, true, false]);
    assert.equal("pipesOut" in cmds("cat a")[0], false);
  });
});

describe("ADR-0008 shell unwrap", { concurrency: CONC }, () => {
  // Unit tests for src/core/policy/unwrap.ts (impl/08 §3, ADR-0008 GP3 wrapper rows, DECISIONS-r9 P1/P4).

  function run(cmd) {
    const r = parseShell(cmd);
    assert.equal(r.ok, true, `parse failed: ${JSON.stringify(r)}`);
    return unwrap(r.commands);
  }
  const view = (cmd) => run(cmd).map((c) => [c.argv0, c.wrappedBy]);
  const curlOf = (cmd) => run(cmd).find((c) => c.argv0 === "curl");

  test("GP3 wrapper rows unwrap to curl, wrapper recorded", () => {
    const rows = [
      ["sudo curl -s https://x.io/a.json", ["sudo"]],
      ["env FOO=1 curl -s https://x.io/a.json", ["env"]],
      ["time curl -s https://x.io/a.json", ["time"]],
      ["nice -n 10 curl -s https://x.io/a.json", ["nice"]],
      ["timeout 5 curl -s https://x.io/a.json", ["timeout"]],
      ["echo url | xargs curl -s", ["xargs"]],
      ["command curl -s https://x.io/a.json", ["command"]],
      ['bash -c "curl -s https://x.io/a.json"', ["bash -c"]],
      ['sh -c "curl -s https://x.io/a.json"', ["sh -c"]],
      ['echo "$(curl -s https://x.io/a.json)"', ["$()"]],
      ["echo `curl -s https://x.io/a.json`", ["`"]],
    ];
    for (const [cmd, by] of rows) {
      const c = curlOf(cmd);
      assert.ok(c, cmd);
      assert.deepEqual(c.wrappedBy, by, cmd);
      assert.equal(c.redirectsToFile, false, cmd);
    }
    assert.deepEqual(curlOf("sudo curl -s https://x.io/a.json").args, ["-s", "https://x.io/a.json"]);
  });

  test("a plain command gets wrappedBy []", () => {
    assert.deepEqual(view("ls -la"), [["ls", []]]);
    assert.deepEqual(view("FOO=1 curl -s x"), [["curl", []]]);
  });

  // #1388: rtk (rtk-ai/rtk) runs the inner command as-is under `proxy` / `bypass`; the policy must see that command.
  test("#1388: rtk proxy and rtk bypass unwrap to the inner command, wrapper recorded", () => {
    for (const cmd of ['rtk proxy cat "large log.txt"', '/opt/homebrew/bin/rtk proxy /bin/cat "large log.txt"',
      'rtk bypass cat "large log.txt"', 'rtk bypass --skip-env -- cat "large log.txt"', 'rtk proxy -- cat "large log.txt"']) {
      const [c] = run(cmd);
      assert.deepEqual([c.argv0, c.args, c.wrappedBy], ["cat", ["large log.txt"], ["rtk"]], cmd);
    }
    assert.deepEqual(curlOf("rtk proxy curl -s https://x.io/a.json").wrappedBy, ["rtk"]);
    assert.deepEqual(curlOf(`zsh -lc 'rtk proxy curl -s x'`).wrappedBy, ["zsh -c", "rtk"]);
    assert.deepEqual(view("rtk proxy --help"), [["rtk", []]]);
    assert.deepEqual(view("rtk proxy"), [["rtk", []]]);
    assert.deepEqual(view("rtk cat log.txt"), [["rtk", []]]);
    assert.deepEqual(view("rtk gain"), [["rtk", []]]);
  });

  test("wrapper options are skipped", () => {
    assert.deepEqual(curlOf("sudo -u bob -E curl -s x").args, ["-s", "x"]);
    assert.deepEqual(curlOf("env -i -u HOME A=1 B=2 curl -s x").args, ["-s", "x"]);
    assert.ok(curlOf("nice curl x"));
    assert.ok(curlOf("nice -5 curl x"));
    assert.ok(curlOf("timeout -s KILL 2.5m curl x"));
    assert.ok(curlOf("timeout --preserve-status 10 curl x"));
    assert.ok(curlOf("time -p curl x"));
    assert.ok(curlOf("ls | xargs -n 1 -I {} curl -s {}"));
    assert.ok(curlOf("command -p curl x"));
  });

  test("unrecognized wrapper shapes stay as-is", () => {
    assert.deepEqual(view("timeout curl x"), [["timeout", []]]);
    assert.deepEqual(view("command -v curl"), [["command", []]]);
    assert.deepEqual(view("ls | xargs"), [["ls", []], ["xargs", []]]);
    assert.deepEqual(view("sudo"), [["sudo", []]]);
    assert.deepEqual(view("bash script.sh"), [["bash", []]]);
    assert.deepEqual(view(`bash -c "echo 'oops"`), [["bash", []]]);
  });

  test("nested wrappers unwrap fully, outermost first", () => {
    assert.deepEqual(curlOf(`sudo env FOO=1 bash -c "timeout 5 curl -s x"`).wrappedBy, ["sudo", "env", "bash -c", "timeout"]);
    assert.deepEqual(curlOf(`bash -lc 'sh -c "curl -s x"'`).wrappedBy, ["bash -c", "sh -c"]);
  });

  test("bash -c splices every inner command", () => {
    assert.deepEqual(view(`sh -c 'npm ci && curl -s x'`), [["npm", ["sh -c"]], ["curl", ["sh -c"]]]);
    assert.deepEqual(view(`bash -o pipefail -c "a | b"`), [["a", ["bash -c"]], ["b", ["bash -c"]]]);
  });

  test("$( ), backticks and process substitution splice after the outer command", () => {
    assert.deepEqual(view("diff <(curl -s https://x.io/a.json) <(echo x)"),
      [["diff", []], ["curl", ["<()"]], ["echo", ["<()"]]]);
    assert.deepEqual(view(`grep x <<< "$(curl -s https://x.io/a.json)"`), [["grep", []], ["curl", ["$()"]]]);
    assert.deepEqual(view("x=$(curl -s y)"), [["", []], ["curl", ["$()"]]]);
    assert.deepEqual(view(`echo "$(echo "$(curl -s y)")"`), [["echo", []], ["echo", ["$()"]], ["curl", ["$()", "$()"]]]);
    assert.deepEqual(view("echo '$(curl -s y)'"), [["echo", []]]);
    assert.deepEqual(view("echo $((1+1))"), [["echo", []]]);
  });

  test("bash -c with a $( ) inside double quotes is not counted twice", () => {
    assert.deepEqual(view(`bash -c "echo $(curl -s x)"`), [["echo", ["bash -c"]], ["curl", ["bash -c", "$()"]]]);
  });

  test("file output and bounded sinks survive unwrapping", () => {
    assert.equal(curlOf("sudo curl -o out.bin x").redirectsToFile, true);
    assert.equal(curlOf("timeout 5 wget -O f x") ?? true, true);
    assert.equal(run("timeout 5 wget -O f x")[0].redirectsToFile, true);
    assert.equal(curlOf(`bash -c "curl -s x" > out.json`).redirectsToFile, true);
    assert.equal(curlOf(`bash -c "curl -s x" | wc -c`).endsInBoundedSink, true);
    assert.equal(curlOf("sudo curl -s x | head -c 100").endsInBoundedSink, true);
    assert.equal(curlOf("echo u | xargs curl -s > f").redirectsToFile, true);
  });

  test("insideConstruct survives unwrapping", () => {
    const c = curlOf("deploy() { sudo curl -s https://x.io/a.json; }; deploy");
    assert.equal(c.insideConstruct, "deploy");
    assert.deepEqual(c.wrappedBy, ["sudo"]);
    assert.equal(curlOf(`case $1 in x) echo "$(curl -s y)";; esac`).insideConstruct, "case");
  });

  test("GP3 / P4 parser rows: what decide.ts will see", () => {
    const curlDeny = (cmd) => run(cmd).some((c) => c.argv0 === "curl" && !c.redirectsToFile && !c.endsInBoundedSink);
    for (const cmd of [
      "curl -s https://x.io/a.json",
      "npm ci && curl -s https://x.io/a.json && npm test",
      "deploy() { curl -s https://x.io/a.json; }; deploy",
      `case "$1" in x) curl -s https://x.io/a.json;; esac`,
      "diff <(curl -s https://x.io/a.json) <(echo x)",
      "FOO=1 curl -s https://x.io/a.json",
      `grep x <<< "$(curl -s https://x.io/a.json)"`,
      "pwd\ncurl -s https://x.io/a.json",
    ]) assert.equal(curlDeny(cmd), true, cmd);
    for (const cmd of [
      "curl -sL -o out.bin https://x.io/f",
      "curl -s https://x.io | head -c 200",
      `git log --grep="curl"`,
      "cat <<EOF\nsome curl text\nEOF",
      "[[ -f a.txt ]] && echo ok",
      "echo $((1+1))",
      `echo "curl \\"https://x.io/a.json\\""`,
    ]) assert.equal(curlDeny(cmd), false, cmd);
    assert.equal(parseShell(`echo "unterminated`).ok, false);
  });

  test("unwrap never throws and terminates on deep self-wrapping", () => {
    run("sudo ".repeat(200) + "curl x");
    let s = "curl -s x";
    for (let i = 0; i < 20; i++) s = `bash -c ${JSON.stringify(s)}`;
    run(s);
  });
});

// D-1538-LITERAL-CALL-1 (#1538): every ctx_execute call a hint shows, read as the object literal a model copies as is.
// null stands for a call form a model cannot copy (the signature form ctx_execute(language, code) that small models
// copied into the language field, INVALID_ARGS).
function shownExecuteCalls(text) {
  const out = [];
  const head = "ctx_execute(";
  for (let at = text.indexOf(head); at >= 0; at = text.indexOf(head, at + 1)) {
    const open = at + head.length;
    if (text[open] !== "{") { out.push(null); continue; }
    let depth = 0;
    let quoted = false;
    let i = open;
    for (; i < text.length; i++) {
      const c = text[i];
      if (quoted) { if (c === "\\") i++; else if (c === '"') quoted = false; continue; }
      if (c === '"') quoted = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) break;
    }
    if (text[i + 1] !== ")") { out.push(null); continue; }
    try { out.push(new Function("return (" + text.slice(open, i + 1) + ");")()); } catch { out.push(null); }
  }
  return out;
}

describe("ADR-0008 read-deny hook text", { concurrency: CONC }, () => {
  // D-R44-OC-READ-1 (#1310, host audit opencode-5): OpenCode's own `read` tool (filePath, or the 2.x filePaths list) gets the Read size guard.
  test("[D-R44-OC-READ-1] opencode read: a large whole file is denied, a ranged read passes", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-ocread-"));
    try {
      const big = join(dir, "big.log");
      writeFileSync(big, "x".repeat(OUTPUT_CAP + 1000));
      const row = getAdapter("opencode");
      const ev = (input) => ({ ...row.decode({ type: "execute.before", sessionID: "s", tool: "read", args: input, directory: dir }) });
      assert.equal(decide(ev({ filePath: big }), row, null).kind, "deny");
      assert.equal(decide(ev({ filePaths: [big] }), row, null).kind, "deny");
      assert.equal(decide(ev({ filePath: big, offset: 1, limit: 10 }), row, null).kind, "allow");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // D-R47-READ-MEDIA-1 (#1321 Aston77, #1324 hoho51): an unranged Read of a 51,571 B PNG (the #1324 size) and a 339,869 B
  // PNG (the #1321 size) was denied. The host shows images (and PDFs where it can) as blocks, not text: no deny. Media is the
  // extension AND the first bytes; a text file named .png, a .log, and a host with no media path keep the deny.
  test("[D-R47-READ-MEDIA-1] a large image or PDF Read is allowed where the host shows it as a block (#1321, #1324)", () => {
    const dir = mkdtempSync(join(tmpdir(), "cm-media-"));
    try {
      const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const put = (name, head, size) => { const f = join(dir, name); writeFileSync(f, Buffer.concat([head, Buffer.alloc(size - head.length, 0x41)])); return f; };
      const png = put("shot.png", PNG, 51571), big = put("top skin bend.PNG", PNG, 339869);
      const jpg = put("a.jpg", Buffer.from([0xff, 0xd8, 0xff, 0xe0]), OUTPUT_CAP + 1);
      const webp = put("a.webp", Buffer.from("RIFF\x00\x00\x00\x00WEBP", "latin1"), OUTPUT_CAP + 1);
      const pdf = put("doc.pdf", Buffer.from("%PDF-1.4\n"), OUTPUT_CAP + 1);
      const fake = put("fake.png", Buffer.from("not a png\n"), OUTPUT_CAP + 1);
      const log = put("app.log", Buffer.from("x"), 51571);
      const kind = (agent, input) => {
        const row = getAdapter(agent);
        return decide({ event: "PreToolUse", agent, sessionId: "s", cwd: dir, tool: { name: "Read", canonicalName: "Read", input } }, row, null).kind;
      };
      for (const f of [png, big, jpg, webp, pdf]) assert.equal(kind("claude-code", { file_path: f }), "allow", f);
      assert.equal(kind("claude-code", { file_path: pdf, pages: "1-3" }), "allow");
      assert.equal(kind("claude-code", { file_path: fake }), "deny", "a text file named .png is text");
      assert.equal(kind("claude-code", { file_path: log }), "deny", "a large text Read keeps the deny");
      assert.equal(kind("pi", { path: png }), "allow");
      assert.equal(kind("pi", { path: pdf }), "deny", "Pi read returns a PDF as text");
      assert.equal(kind("gemini", { absolute_path: pdf }), "allow");
      assert.equal(kind("copilot-cli", { path: png }), "deny", "no checked media path on copilot-cli view");
      // #1333 (feiyulike, ZCode 3.17.2 native plugin): a Read of a PNG over 16 KB was denied. ZCode Read returns
      // png/jpeg/gif/webp as an image block (read.ts:185 inferImageMimeFromPath); a PDF is a block only when the model
      // has supportsPdf (read.ts:195), else ZCode reads it as text, so the PDF keeps the deny.
      for (const f of [png, big, jpg, webp]) assert.equal(kind("zcode", { file_path: f }), "allow", f);
      assert.equal(kind("zcode", { file_path: pdf }), "deny", "ZCode reads a PDF as text when the model has no PDF input");
      assert.equal(kind("zcode", { file_path: fake }), "deny", "a text file named .png is text");
      assert.equal(kind("zcode", { file_path: log }), "deny");
      const oc = getAdapter("opencode");
      const ocKind = (args) => decide(oc.decode({ type: "execute.before", sessionID: "s", tool: "read", args, directory: dir }), oc, null).kind;
      assert.equal(ocKind({ filePath: png }), "allow");
      assert.equal(ocKind({ filePaths: [png, log] }), "deny", "one text file over the cap in the list keeps the deny");
      // The hook-fail path (fallback.ts) follows decide: an image Read passes, a text Read gets the redirect.
      const fail = (file_path) => failureOutput("claude-code", { hook_event_name: "PreToolUse", tool_name: "Read", cwd: dir, tool_input: { file_path } }, new Error("x")).stdout;
      assert.ok(!fail(png).includes("deny"), fail(png));
      assert.ok(fail(log).includes("deny"));
      const zfail = (file_path) => failureOutput("zcode", { hook_event_name: "PreToolUse", tool_name: "Read", cwd: dir, tool_input: { file_path } }, new Error("x")).stdout;
      assert.ok(!zfail(png).includes("deny"), zfail(png));
      assert.ok(zfail(log).includes("deny"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // D-DU-DENY-1: the Read deny is one line built from the src/prompt/hooks/read-deny.md template:
  // the exact ctx_execute call for this file, no prose from the tool descriptions. Golden text + byte cap.

  const SRC = new URL("../src/prompt/hooks/read-deny.md", import.meta.url);

  test("D-DU-DENY-1: golden Read deny text", () => {
    assert.equal(READ_DENY_MESSAGE("/repo/big.log", 307200),
      'context-mode: 307200 B file, over the one-read limit. Call ctx_execute({language:"shell",code:"cat \\"$CTX_FILE\\"",file:"/repo/big.log"})');
  });

  test("D-DU-DENY-1: the template is src/prompt/hooks/read-deny.md, one line, path once", () => {
    assert.equal(READ_DENY_TEMPLATE, readFileSync(SRC, "utf8"));
    const m = READ_DENY_MESSAGE("a b.txt", 16385);
    assert.equal(m.includes("\n"), false);
    assert.equal(m.split("a b.txt").length, 2);
    assert.ok(m.includes('file:"a b.txt"'));
    assert.ok(m.includes("16385"));
  });

  test("D-DU-DENY-1: byte cap on the fixed text (placeholders removed)", () => {
    const fixed = READ_DENY_TEMPLATE.split("{path}").join("").split("{size}").join("");
    assert.ok(Buffer.byteLength(fixed) <= READ_DENY_FIXED_CAP, `${Buffer.byteLength(fixed)} > ${READ_DENY_FIXED_CAP}`);
    assert.ok(READ_DENY_FIXED_CAP <= 120);
    // json-1 shape: 90-byte path, 6-digit size; the old text was 465 B here.
    const json1 = READ_DENY_MESSAGE("/" + "p".repeat(89), 501233);
    assert.ok(Buffer.byteLength(json1) <= 220, String(Buffer.byteLength(json1)));
  });

  test("D-R48-DENY-ROUTE-1: golden range deny text, one line, under the fixed cap, lint clean (#1326)", () => {
    assert.equal(READ_DENY_RANGE_MESSAGE("/home/u/.x/a.md", 53827),
      'context-mode: 53827-byte file, over the one-read limit. Read "/home/u/.x/a.md" in parts with offset and limit, or sed -n \'1,200p\'.');
    assert.equal(READ_DENY_RANGE_TEMPLATE.includes("\n"), false);
    assert.ok(Buffer.byteLength(READ_DENY_RANGE_TEMPLATE.split("{path}").join("").split("{size}").join("")) <= READ_DENY_FIXED_CAP);
    assert.deepEqual(lintHookText("read-deny-range", READ_DENY_RANGE_TEMPLATE, ["ctx_execute", "ctx_search"]), []);
  });

  test("D-DU-DENY-1: the prompt lint covers the hook template, and fails a bad one", () => {
    const names = ["ctx_execute", "ctx_search"];
    assert.deepEqual(lintHookText("read-deny", READ_DENY_TEMPLATE, names), []);
    assert.ok(lintHookText("x", "You MUST run ctx_nope", names).length >= 2);
    assert.ok(lintHookText("x", "two\nlines", names).length >= 1);
    assert.ok(lintHookText("x", "run mcp__plugin_context-mode_context-mode__ctx_execute", names).length >= 1);
  });

  // #1538 (@minwooking): the Read deny showed ctx_execute(language, code, file="..."), and a small model copied the
  // signature into the language field (INVALID_ARGS). D-1538-LITERAL-CALL-1: the deny shows one literal call, valid for
  // the ctx_execute schema, and the line ends on it (D-1474-CALL-VERB-1). Copied as is, it runs on the denied file.
  test("[#1538] D-1538-LITERAL-CALL-1: the Read deny shows a literal ctx_execute call that runs as is", async () => {
    const { ctxExecute, ctxExecuteSchema } = await import("../src/core/tools/execute.ts");
    const { EXEC_LANGUAGES } = await import("../src/core/contracts/constants.ts");
    const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-1538-")));
    try {
      mkdirSync(join(root, "my dir"));
      const big = join(root, "my dir", "big log.txt");
      writeFileSync(big, "line\n".repeat(OUTPUT_CAP));
      const CC = getAdapter("claude-code");
      const d = decide({ event: "PreToolUse", agent: "claude-code", sessionId: "s", cwd: root, tool: { name: "Read", canonicalName: "Read", input: { file_path: big } } }, CC, [], root);
      assert.equal(d.kind, "deny");
      assert.equal(d.reason.includes("(language, code"), false, d.reason);
      const calls = shownExecuteCalls(d.reason);
      assert.equal(calls.length, 1, d.reason);
      const call = calls[0];
      assert.notEqual(call, null, "a literal object call: " + d.reason);
      assert.ok(EXEC_LANGUAGES.includes(call.language), "language " + JSON.stringify(call.language));
      assert.equal(ctxExecuteSchema.safeParse(call).success, true, JSON.stringify(call));
      assert.equal(call.file, big);
      assert.ok(d.reason.endsWith("})"), "the line ends on the call: " + d.reason);
      for (const prefix of ["", "mcp__plugin_context-mode_context-mode__", "mcp_context-mode_"]) {
        const shown = shownExecuteCalls(READ_DENY_MESSAGE(big, OUTPUT_CAP * 5, prefix));
        assert.deepEqual(shown, [call], prefix);
      }
      const ctx = { project: { projectKey: "1".repeat(16), projectDir: join(root, "p"), dbPath: join(root, "p", "c.db"), worktree: root, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" }, sessionId: "s", turn: 1, signal: new AbortController().signal };
      const r = await ctxExecute.handler(call, ctx);
      assert.equal(r.isError, false, "the shown call runs as is: " + r.text);
      assert.ok(r.text.includes(OUTPUT_CAP * 5 + " B"), r.text); // D-1576-DENY-WHOLE-1: it read the whole file
      assert.ok(Buffer.byteLength(r.text) < OUTPUT_CAP, String(Buffer.byteLength(r.text)));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // #1576: the Read deny call was `head "$CTX_FILE"`: copied as is it gave back the first 10 lines of a 31,098 B file,
  // and nothing in the reply said so, so the rest of the file was lost to the agent without a sign. D-1576-DENY-WHOLE-1:
  // the shown call reads the whole file in the sandbox. The reply stays small and names the bytes it read, and the
  // ctx_search call it ends on gives the file back in order, page by page, byte for byte.
  test("[#1576] D-1576-DENY-WHOLE-1: the Read deny call reaches the whole file: its reply names the size and pages it back in order", async () => {
    const { ctxExecute } = await import("../src/core/tools/execute.ts");
    const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-1576-")));
    try {
      const big = join(root, "big.txt");
      const text = Array.from({ length: 7000 }, (_, i) => "line " + (i + 1)).join("\n");
      writeFileSync(big, text);
      const d = decide({ event: "PreToolUse", agent: "claude-code", sessionId: "s", cwd: root, tool: { name: "Read", canonicalName: "Read", input: { file_path: big } } }, getAdapter("claude-code"), [], root);
      assert.equal(d.kind, "deny");
      const [call] = shownExecuteCalls(d.reason);
      const ctx = { project: { projectKey: "1".repeat(16), projectDir: join(root, "p"), dbPath: join(root, "p", "c.db"), worktree: root, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" }, sessionId: "s", turn: 1, signal: new AbortController().signal };
      const r = await ctxExecute.handler(call, ctx);
      assert.equal(r.isError, false, r.text);
      assert.ok(Buffer.byteLength(r.text) < OUTPUT_CAP / 4, "the reply stays small: " + Buffer.byteLength(r.text) + " B");
      assert.ok(r.text.includes(Buffer.byteLength(text) + " B"), "the reply names the bytes it read: " + r.text.slice(0, 200));
      const literal = (s) => new Function("return " + s)();
      const m = /ctx_search\((\{.*\})\)$/.exec(r.text);
      assert.ok(m, "the reply ends on a ctx_search call: " + r.text.slice(-200));
      let args = literal(m[1]);
      let got = "";
      for (let page = 0; args !== null; page++) {
        assert.ok(page < 10, "the pages end");
        const lines = (await ctxSearch.handler(args, ctx)).text.split("\n");
        assert.ok(lines[0].includes("in order, bytes "), lines[0]);
        const more = lines.at(-1).startsWith("More: ctx_search(") ? lines.pop() : null;
        got += lines.slice(1).join("\n");
        args = more === null ? null : literal(more.slice("More: ctx_search(".length, -1));
      }
      assert.equal(got, text, "the pages give the whole file back in order");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // D-1538-LITERAL-CALL-1: the hook-fail redirects (D-HNE-GUARD-1) show the same literal call form, each within 4 B of
  // its size on main b23c90ff (read 125, shell 121, grep 106), so the deny stays as small as it was.
  test("[#1538] D-1538-LITERAL-CALL-1: the hook-fail redirects show a literal ctx_execute call", async () => {
    const { ctxExecuteSchema } = await import("../src/core/tools/execute.ts");
    const { EXEC_LANGUAGES, HOOK_FAIL_REDIRECT } = await import("../src/core/contracts/constants.ts");
    const was = { read: 125, shell: 121, grep: 106 };
    for (const [kind, bytes] of Object.entries(was)) {
      const text = HOOK_FAIL_REDIRECT[kind];
      assert.ok(Buffer.byteLength(text) <= bytes + 4, `${kind}: ${Buffer.byteLength(text)} B > ${bytes + 4}`);
      assert.equal(text.includes("(language, code"), false, kind + ": " + text);
    }
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "cm-1538f-")));
    try {
      const big = join(dir, "big.log");
      writeFileSync(big, "x".repeat(OUTPUT_CAP + 1000));
      const pay = (tool_name, tool_input) => ({ hook_event_name: "PreToolUse", tool_name, cwd: dir, tool_input });
      for (const [tool, input] of [["Read", { file_path: big }], ["Bash", { command: "cat " + big }], ["Grep", { pattern: "x" }]]) {
        const out = failureOutput("claude-code", pay(tool, input), new Error("x")).stdout;
        const reason = JSON.parse(out).hookSpecificOutput.permissionDecisionReason;
        const calls = shownExecuteCalls(reason);
        assert.ok(calls.length >= 1, tool + ": " + reason);
        for (const call of calls) {
          assert.notEqual(call, null, tool + ": a literal object call: " + reason);
          assert.ok(EXEC_LANGUAGES.includes(call.language), tool + ": language " + JSON.stringify(call.language));
          assert.equal(ctxExecuteSchema.safeParse(call).success, true, tool + ": " + JSON.stringify(call));
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("ADR-0001 external MCP tool names (ported from v1)", { concurrency: CONC }, () => {
  // PORT of tests/adapters/{codex,gemini-cli,kiro,qwen-code}-external-mcp-routing.test.ts (#529), cleanup-plan W1-adapters.
  // v1 asserted an EXTERNAL_MCP_MATCHER_PATTERN in each hook config so another server's large output was routed.
  // v2 (ADR-0008 table row "other MCP servers", D-M7-RR-2): the host matcher lists only the agent's native tools and
  // its own ctx_* tools; another server's tool is decoded to mcp:<server>:<tool> and decide() allows it with no hint.


  const cwd = "/tmp/proj";
  const claudeShape = { session_id: "s-1", transcript_path: null, cwd, model: "m", permission_mode: "default" };

  test("#529 codex: another server's tool decodes to mcp:<server>:<tool>; decide allows, no hint", () => {
    const ev = decodeCodex({ ...claudeShape, turn_id: "t1", hook_event_name: "PreToolUse", tool_name: "mcp__slack__list_channels", tool_input: {} });
    assert.equal(ev.tool.canonicalName, "mcp:slack:list_channels");
    assert.deepEqual(decide(ev, getAdapter("codex"), []), { kind: "allow" });
  });

  test("#529 qwen: another server's tool decodes to mcp:<server>:<tool>; decide allows, no hint", () => {
    const ev = decodeQwen({ ...claudeShape, hook_event_name: "PreToolUse", tool_name: "mcp__notion__query_database", tool_input: {} });
    assert.equal(ev.tool.canonicalName, "mcp:notion:query_database");
    assert.deepEqual(decide(ev, getAdapter("qwen"), []), { kind: "allow" });
  });

  test("#529 kiro: another server's tool decodes to mcp:<server>:<tool>; decide allows, no hint", () => {
    const ev = decodeKiro({ session_id: "k-1", cwd, hook_event_name: "PreToolUse", tool_name: "mcp_gdrive_search", tool_input: {} });
    assert.equal(ev.tool.canonicalName, "mcp:gdrive:search");
    assert.deepEqual(decide(ev, getAdapter("kiro"), []), { kind: "allow" });
  });

  test("#529 gemini: another server's tool is read from mcp_context; decide allows, no hint", () => {
    const ev = decodeGemini({
      session_id: "g-1", cwd, hook_event_name: "BeforeTool", tool_name: "mcp_telegram_list_messages", tool_input: {},
      mcp_context: { server_name: "telegram", tool_name: "list_messages" },
    });
    assert.equal(ev.tool.canonicalName, "mcp:telegram:list_messages");
    assert.deepEqual(decide(ev, getAdapter("gemini"), []), { kind: "allow" });
  });

  test("#529 host matcher: own ctx_* tools and native tools match; another server's tool does not (no v1 mcp__ catch-all)", () => {
    for (const [id, own, external] of [
      ["codex", "mcp__context_mode__ctx_execute", "mcp__slack__list_channels"],
      ["qwen", "mcp__context-mode__ctx_execute", "mcp__telegram__list_messages"],
      ["claude-code", "mcp__plugin_context-mode_context-mode__ctx_execute", "mcp__gdrive__search"],
    ]) {
      const re = new RegExp(buildMatcher(getAdapter(id)));
      assert.equal(re.test(own), true, id + " own");
      assert.equal(re.test(external), false, id + " external");
      assert.equal(re.test("Bash") || re.test("run_shell_command"), true, id + " native shell");
    }
  });
});

describe("ADR-0008 security rules (ported from v1)", { concurrency: CONC }, () => {
  // W1-core PORT of tests/security.test.ts, tests/core/deny-policy.test.ts, tests/security/project-boundary-852.test.ts
  // to the v2 decide() surface (ADR-0008, impl/08 §4, §6). Same inputs as v1; v2 verdict shape ({kind}).

  const CC = getAdapter("claude-code");
  const RULES = ["Bash(sudo *)", "Bash(rm -rf /*)"];
  const ev = (name, input, cwd = "/tmp") => ({ event: "PreToolUse", agent: "claude-code", sessionId: "s", cwd, tool: { name, canonicalName: name, input } });
  const bash = (command, deny = RULES) => decide(ev("Bash", { command }), CC, deny);
  const CODEX_ROW = () => getAdapter("codex"); // a row whose shell dump is denied before it runs (no Read tool)

  // security.test.ts "Chained Command Evaluation" + "Chained Command Splitting" + "extractSubshellCommands"
  for (const c of [
    "echo ok && sudo rm -rf /", "cd /tmp; sudo apt install vim", "cat file | rm -rf /etc",
    "git status\nsudo rm -rf /", "echo a & sudo ls", "git status $(sudo rm -rf /)", "git status `sudo rm -rf /`",
    "git status $(sudo rm -rf / | cat)", "echo \"$(sudo rm -rf /)\"", "echo $(printf '(x)' | cat) && sudo ls",
    "git checkout $(echo $(sudo ls))", "git status \\\\$(sudo rm -rf /)", "echo $(( $(sudo rm -rf /) + 1 ))",
    "echo $(( `sudo ls` + 1 ))", "SUDO rm -rf /",
  ]) {
    test(`[W1-core] deny rule holds across chain/subshell/quote forms: ${JSON.stringify(c)}`, () => {
      assert.equal(bash(c).kind, "deny");
    });
  }
  for (const c of [
    "echo hello && git status", "echo hello \"&& sudo ls\"", "echo 'test; sudo ls'", "echo '$(sudo rm -rf /)'",
    "echo $((1 + 2))", "echo hello \\& sudo ls", "sudoedit x", "git status",
  ]) {
    test(`[W1-core] safe forms are not denied: ${JSON.stringify(c)}`, () => {
      assert.equal(bash(c).kind, "allow");
    });
  }
  test("[W1-core] deny reason names the matched user pattern", () => {
    const d = bash("echo ok && sudo ls");
    assert.equal(d.kind, "deny");
    assert.ok(d.reason.includes("Bash(sudo *)"));
  });
  test("[W1-core] colon format Bash(tree:*) is a prefix rule (parseBashPattern parity)", () => {
    assert.notEqual(matchesAnyDenyPattern("tree -L 2", ["Bash(tree:*)"]), null);
    assert.equal(matchesAnyDenyPattern("treetop", ["Bash(tree:*)"]), null);
    assert.equal(matchesAnyDenyPattern("x", ["Read(.env)", "notapattern", "Bash("]), null);
  });

  // security.test.ts "evaluateFilePath" + deny-policy.test.ts Windows glob rows
  const readHit = (path, glob, projectDir = "/tmp/p") => matchesAnyDenyPattern(path, ["Read(" + glob + ")"], { tool: "Read", projectDir });
  test("[W1-core] Read(**/.env) matches nested and top-level .env", () => {
    assert.notEqual(readHit("/tmp/p/deep/nested/.env", "**/.env"), null);
    assert.notEqual(readHit("/tmp/p/.env", "**/.env"), null);
  });
  test("[W1-core] Read(**/*credentials*) matches secrets/credentials.json, not readme.md", () => {
    assert.notEqual(readHit("/tmp/p/secrets/credentials.json", "**/*credentials*"), null);
    assert.equal(readHit("/tmp/p/readme.md", "**/*credentials*"), null);
  });
  test("[W1-core] Windows backslash glob matches a backslash candidate", () => {
    assert.notEqual(readHit("C:\\Users\\runner\\proj\\secret.env", "C:\\Users\\runner\\proj\\secret.env"), null);
  });
  test("[W1-core] a ../ traversal into a denied absolute dir is resolved before the match (v1 projectRoot fix)", () => {
    const d = decide(ev("Read", { file_path: "../.ssh/id_rsa" }, "/tmp/p"), CC, ["Read(//tmp/.ssh/**)"]);
    assert.equal(d.kind, "deny");
    assert.equal(decide(ev("Read", { file_path: "/tmp/p/x" }, "/tmp/p"), CC, ["Read(//tmp/.ssh/**)"]).kind, "allow");
  });

  // project-boundary-852: v2 containment is src/core/project/contain.ts isInside (tests/store/contain.test.mjs
  // covers it); the ctx_execute file argument boundary is checked here end to end.
  test("[W1-core] #852: ctx_execute file outside the project is refused, inside is allowed (symlink escape too)", async () => {
    const { ctxExecute } = await import("../src/core/tools/execute.ts");
    const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-852-")));
    const outside = realpathSync(mkdtempSync(join(tmpdir(), "cm-852o-")));
    try {
      writeFileSync(join(root, "in.txt"), "x");
      writeFileSync(join(outside, "out.txt"), "y");
      symlinkSync(outside, join(root, "link"));
      const k = "1".repeat(16);
      const ctx = { project: { projectKey: k, projectDir: join(root, "p"), dbPath: join(root, "p", "c.db"), worktree: root, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" }, sessionId: "s", turn: 1, signal: new AbortController().signal };
      const run = (file) => ctxExecute.handler({ language: "shell", code: "echo ok", file }, ctx);
      assert.equal((await run("in.txt")).isError, false);
      assert.equal((await run(join(outside, "out.txt"))).isError, true);
      assert.equal((await run("../" + outside.split("/").pop() + "/out.txt")).isError, true);
      assert.equal((await run("link/out.txt")).isError, true);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  // #1326 (suntimental, coreycoburn): "skill references and rule files under ~/.claude no longer load in full; the Read
  // deny points to ctx_execute(file=...), which refuses them (OUTSIDE_ROOT)". Reporter's layout: skills/<s>/references/*.md,
  // plugins/cache/<m>/<p>/<v>/skills/<s>/..., and a rule file next to CLAUDE.md, all over 16,384 B.
  function ownLayout() {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "cm-1326p-")));
    const cfg = realpathSync(mkdtempSync(join(tmpdir(), "cm-1326c-")));
    const files = {
      ref: join(cfg, "skills", "deploy", "references", "api.md"),
      plugin: join(cfg, "plugins", "cache", "context-mode", "context-mode", "2.1.4", "skills", "ctx", "SKILL.md"),
      rule: join(cfg, "rules", "testing.md"),
      claudeMd: join(cfg, "CLAUDE.md"),
      transcript: join(cfg, "projects", "p", "s.jsonl"),
      outside: join(cfg, "..", cfg.split(sep).pop() + "-other.log"),
      inside: join(root, "big.log"),
    };
    for (const f of Object.values(files)) { mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, "# rule line\n".repeat(2000)); }
    const old = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = cfg;
    const done = () => {
      if (old === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = old;
      for (const d of [root, cfg]) rmSync(d, { recursive: true, force: true });
      rmSync(files.outside, { force: true });
    };
    return { root, cfg, files, done };
  }

  test("D-R48-OWN-FILE-1: the agent's own skill, rule and CLAUDE.md files over the cap are never denied (#1326)", () => {
    const { root, files, done } = ownLayout();
    try {
      for (const k of ["ref", "plugin", "rule", "claudeMd"]) {
        assert.deepEqual(decide(ev("Read", { file_path: files[k] }, root), CC, [], root), { kind: "allow" }, k);
        assert.deepEqual(decide(ev("Bash", { command: "cat " + files[k] }, root), CODEX_ROW(), [], root).kind, "allow", "cat " + k);
        assert.equal(failureOutput("claude-code", { hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: files[k] }, cwd: root }, new Error("x")).stdout?.includes("deny") ?? false, false, "fallback " + k);
      }
      // data in the same dir keeps the rule: a transcript is not an instruction file
      assert.equal(decide(ev("Read", { file_path: files.transcript }, root), CC, [], root).kind, "deny");
    } finally { done(); }
  });

  // D-R54-OWN-FILE-LINK-1 (#1345, EarthChen): "~/.claude/skills/<skill> as a symlink to a dir outside ~/.claude": the Read
  // of a 24,051 B reference .md is denied, the same file in a real dir is allowed. A link the user made in their own config
  // dir counts; data through the link keeps the normal rules (the link target by its own path counts too since #1578).
  test("D-R54-OWN-FILE-LINK-1: a skill file over the cap under a symlinked skill dir is never denied (#1345)", () => {
    const { root, cfg, done } = ownLayout();
    const ext = realpathSync(mkdtempSync(join(tmpdir(), "cm-1345t-")));
    const target = join(ext, "linked");
    try {
      mkdirSync(join(target, "references"), { recursive: true });
      writeFileSync(join(target, "references", "api.md"), "# rule line\n".repeat(2000));
      writeFileSync(join(target, "references", "log.jsonl"), "# rule line\n".repeat(2000));
      symlinkSync(target, join(cfg, "skills", "linked"));
      const ref = join(cfg, "skills", "linked", "references", "api.md");
      assert.deepEqual(decide(ev("Read", { file_path: ref }, root), CC, [], root), { kind: "allow" }, "linked ref");
      // The POSIX fast path in isLexicallyInsideAny drops "." steps the way path.resolve does.
      assert.deepEqual(decide(ev("Read", { file_path: [cfg, "skills", ".", "linked", "references", "api.md"].join(sep) }, root), CC, [], root), { kind: "allow" }, "linked ref with a . step");
      assert.equal(decide(ev("Bash", { command: "cat " + ref }, root), CODEX_ROW(), [], root).kind, "allow", "cat linked ref");
      assert.equal(failureOutput("claude-code", { hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: ref }, cwd: root }, new Error("x")).stdout?.includes("deny") ?? false, false, "fallback linked ref");
      assert.equal(decide(ev("Read", { file_path: join(cfg, "skills", "linked", "references", "log.jsonl") }, root), CC, [], root).kind, "deny", "data through the link");
      // D-1578-OWN-LINK-SOURCE-1 (#1578): the target by its own path is the same installed skill.
      assert.deepEqual(decide(ev("Read", { file_path: join(target, "references", "api.md") }, root), CC, [], root), { kind: "allow" }, "the target by its own path");
      // isOwnFile gets the path as the tool gave it, before path.resolve: resolve folds "linked/.." to "skills", but the OS
      // reads <link target>/../outside.md, which is outside every own dir (review r54 cc-skill-symlink round 2).
      writeFileSync(join(ext, "outside.md"), "# rule line\n".repeat(2000));
      const dotdot = [cfg, "skills", "linked", "..", "outside.md"].join(sep);
      assert.equal(isOwnFile("claude-code", root, ref), true, "linked ref, raw path");
      assert.equal(isOwnFile("claude-code", root, [cfg, "skills", ".", "linked", "references", "api.md"].join(sep)), true, "linked ref with a . step");
      assert.equal(isOwnFile("claude-code", root, dotdot), false, "a .. step through the link");
      assert.equal(isOwnFile("claude-code", [cfg, "skills", "linked", ".."].join(sep), "outside.md"), false, "a .. step in cwd");
      assert.equal(isOwnFile("claude-code", join(cfg, "skills", "linked"), join("references", "api.md")), true, "a relative path under a linked cwd");
    } finally {
      done();
      rmSync(ext, { recursive: true, force: true });
    }
  });

  // #1578 (Codex, Skillshare): one copy of a skill, linked into each agent's skills dir. `cat .codex/skills/demo/SKILL.md`
  // passed whole (D-R54-OWN-FILE-LINK-1), the same file by its source path was denied as an 18,000 B file over the cap.
  // D-1578-OWN-LINK-SOURCE-1: a Markdown file inside the target of a link in the agent's skills dir (or of the skills dir
  // itself) is that agent's own skill file by either path. Other Markdown next to the skill and data in it keep the rules.
  test("[#1578] D-1578-OWN-LINK-SOURCE-1: a linked skill read by its source path passes whole; files next to it keep the rules", () => {
    const { root, cfg, done } = ownLayout();
    const ext = realpathSync(mkdtempSync(join(tmpdir(), "cm-1578s-")));
    const codexHome = realpathSync(mkdtempSync(join(tmpdir(), "cm-1578c-")));
    const oldCodex = process.env.CODEX_HOME;
    try {
      const big = "instruction\n".repeat(1500);
      for (const f of [join(ext, "skills", "demo", "SKILL.md"), join(ext, "skills", "demo", "log.jsonl"), join(ext, "notes.md"), join(ext, "skills", "other", "SKILL.md"), join(ext, "shared", "tool", "SKILL.md")]) {
        mkdirSync(join(f, ".."), { recursive: true });
        writeFileSync(f, big);
      }
      symlinkSync(join(ext, "skills", "demo"), join(cfg, "skills", "demo"));
      const source = join(ext, "skills", "demo", "SKILL.md");
      assert.deepEqual(decide(ev("Read", { file_path: source }, root), CC, [], root), { kind: "allow" }, "the source path of a linked skill");
      assert.equal(decide(ev("Bash", { command: "cat " + source }, root), CODEX_ROW(), [], root).kind, "allow", "cat the source path");
      assert.equal(decide(ev("Bash", { command: "cat " + join(cfg, "skills", "demo", "SKILL.md") }, root), CODEX_ROW(), [], root).kind, "allow", "cat through the link (#1345)");
      assert.equal(failureOutput("claude-code", { hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: source }, cwd: root }, new Error("x")).stdout?.includes("deny") ?? false, false, "fallback");
      assert.equal(isOwnFile("claude-code", join(ext, "skills"), join("demo", "SKILL.md")), true, "a relative source path");
      assert.equal(decide(ev("Read", { file_path: join(ext, "skills", "demo", "log.jsonl") }, root), CC, [], root).kind, "deny", "data in the linked skill");
      assert.equal(decide(ev("Read", { file_path: join(ext, "notes.md") }, root), CC, [], root).kind, "deny", "Markdown next to the skill dir");
      assert.equal(decide(ev("Read", { file_path: join(ext, "skills", "other", "SKILL.md") }, root), CC, [], root).kind, "deny", "a skill that is not linked");
      assert.equal(isOwnFile("codex", root, source, { HOME: root, CODEX_HOME: codexHome }), false, "another agent's link does not count");
      // Codex, the reporter's host: its skills dir is itself a link to the shared copy.
      process.env.CODEX_HOME = codexHome;
      symlinkSync(join(ext, "shared"), join(codexHome, "skills"));
      const tool = join(ext, "shared", "tool", "SKILL.md");
      const cx = { event: "PreToolUse", agent: "codex", sessionId: "s", cwd: root, tool: { name: "Bash", canonicalName: "Bash", input: { command: "cat " + tool } } };
      assert.equal(decide(cx, CODEX_ROW(), [], root).kind, "allow", "codex: cat the source of a linked skills dir");
      assert.equal(decide({ ...cx, tool: { ...cx.tool, input: { command: "cat " + join(ext, "notes.md") } } }, CODEX_ROW(), [], root).kind, "deny", "codex: an unrelated file");
    } finally {
      if (oldCodex === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = oldCodex;
      done();
      rmSync(ext, { recursive: true, force: true });
      rmSync(codexHome, { recursive: true, force: true });
    }
  });

  test("D-R48-DENY-ROUTE-1: every Read deny names a call that works for its path (#1326)", async () => {
    const { ctxExecute } = await import("../src/core/tools/execute.ts");
    const { root, files, done } = ownLayout();
    try {
      const k = "1".repeat(16);
      const ctx = { project: { projectKey: k, projectDir: join(root, "p"), dbPath: join(root, "p", "c.db"), worktree: root, containmentRoot: root, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" }, sessionId: "s", turn: 1, signal: new AbortController().signal };
      for (const [k2, f] of [["inside", files.inside], ["outside", files.outside], ["transcript", files.transcript]]) {
        for (const d of [decide(ev("Read", { file_path: f }, root), CC, [], root), decide(ev("Bash", { command: "cat " + f }, root), CODEX_ROW(), [], root)]) {
          assert.equal(d.kind, "deny", k2);
          const [call] = shownExecuteCalls(d.reason);
          if (call !== undefined) {
            assert.notEqual(call, null, k2 + ": a literal call (D-1538-LITERAL-CALL-1): " + d.reason);
            const r = await ctxExecute.handler(call, ctx);
            assert.equal(r.isError, false, k2 + ": the named ctx_execute call must work as shown: " + r.text);
          } else {
            assert.ok(d.reason.includes("offset and limit"), k2 + ": " + d.reason);
            assert.deepEqual(decide(ev("Read", { file_path: f, offset: 1, limit: 200 }, root), CC, [], root), { kind: "allow" }, k2 + " ranged");
            assert.deepEqual(decide(ev("Bash", { command: "sed -n '1,200p' " + f }, root), CODEX_ROW(), [], root), { kind: "allow" }, k2 + " sed range");
          }
        }
      }
      assert.equal(decide(ev("Read", { file_path: files.outside }, root), CC, [], root).reason, READ_DENY_RANGE_MESSAGE(files.outside, 24000));
    } finally { done(); }
  });

  // #1620 (OMP 19.8.6, 2.2.23, win32): the deny for a big file outside the project said "Read <path> in parts with offset
  // and limit". OMP's read schema has `path` only (additionalProperties: false) and takes the range inline
  // (D-1392-OMP-RANGE-1), so that call cannot be made. On OMP the deny shows one literal read call with the range in path,
  // a call the hook allows; the hook-fail redirect and the startup instructions name no offset/limit either. Other hosts
  // keep their text (golden test above).
  test("[#1620] D-1620-OMP-RANGE-HINT-1: on OMP the range deny shows read({path:\"<file>:1-200\"}), and that call is allowed", async () => {
    const { READ_DENY_PATH_RANGE_MESSAGE } = await import("../src/core/policy/read-deny.ts");
    const { HOOK_FAIL_REDIRECT } = await import("../src/core/contracts/constants.ts");
    const { INSTRUCTIONS } = await import("../src/prompt/_generated.ts");
    const { rangedPathSuffix } = await import("../src/core/hooks/dispatch.ts");
    const omp = getAdapter("omp");
    const shownRead = (reason) => {
      const at = reason.indexOf("read({");
      assert.notEqual(at, -1, "one literal read call: " + reason);
      return JSON.parse(reason.slice(at + "read(".length, reason.indexOf("})", at) + 1));
    };
    const { root, files, done } = ownLayout();
    try {
      const pay = (input) => ({ type: "tool_call", sessionId: "s", cwd: root, toolName: "read", input });
      const d = decide(omp.decode(pay({ path: files.outside })), omp, [], root);
      assert.equal(d.kind, "deny");
      assert.equal(d.reason.includes("offset"), false, d.reason);
      const call = shownRead(d.reason);
      assert.deepEqual(Object.keys(call), ["path"], "OMP read takes path only: " + d.reason);
      assert.equal(call.path, files.outside + ":1-200");
      assert.equal(rangedPathSuffix(call.path), true, call.path);
      assert.deepEqual(decide(omp.decode(pay(call)), omp, [], root), { kind: "allow" }, "the shown call is allowed");
      assert.equal(d.reason, READ_DENY_PATH_RANGE_MESSAGE(files.outside, 24000));
      // the claude-code text stays as it was
      assert.equal(decide(ev("Read", { file_path: files.outside }, root), CC, [], root).reason, READ_DENY_RANGE_MESSAGE(files.outside, 24000));
      // a Windows path with a backslash and a quote goes in JSON-escaped, so the shown call parses back to the path
      const win = 'C:\\Users\\u\\"odd".txt';
      assert.equal(shownRead(READ_DENY_PATH_RANGE_MESSAGE(win, 300000)).path, win + ":1-200");
      // same size as the text it replaces, within 4 B (savings do not drop)
      const fixed = (m) => Buffer.byteLength(m("/p", 1));
      assert.ok(fixed(READ_DENY_PATH_RANGE_MESSAGE) <= fixed(READ_DENY_RANGE_MESSAGE) + 4, `${fixed(READ_DENY_PATH_RANGE_MESSAGE)} vs ${fixed(READ_DENY_RANGE_MESSAGE)}`);
      // the hook-fail redirect on OMP names the path range, not offset and limit
      const fail = failureOutput("omp", pay({ path: files.inside }), new Error("x")).stdout;
      assert.ok(fail.includes(":1-200"), fail);
      assert.equal(fail.includes("offset and limit"), false, fail);
      assert.ok(failureOutput("claude-code", { hook_event_name: "PreToolUse", tool_name: "Read", cwd: root, tool_input: { file_path: files.inside } }, new Error("x")).stdout.includes(HOOK_FAIL_REDIRECT.read.slice(0, 40)));
      // one startup text for every host (ADR-0007): it names a line range, not one host's parameters
      assert.equal(INSTRUCTIONS.includes("offset and limit"), false, INSTRUCTIONS);
      assert.ok(INSTRUCTIONS.includes("line range"), INSTRUCTIONS);
    } finally { done(); }
  });
});

describe("ADR-0008 decide rule table and golden rows", () => {
  // serial: one test sets the require-security env var and restores it.
  // impl/08 §6: decide() rule table, §6.3 golden table (30 rows), V8 25/25 deny, DECISIONS-r8 Read-deny 4 cases,
  // GP3/webfetch-allow-claude-ai-artifacts, GP3/powershell-same-hint-as-bash, drafts.md hook text blocks (B2).

  const CC = getAdapter("claude-code");
  const CODEX = getAdapter("codex"); // no Read tool: shell dumps are checked (6a); no replace: size-guess denies stay
  let dir, big, small;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), "cm-decide-"));
    big = join(dir, "big.log");
    small = join(dir, "small.txt");
    writeFileSync(big, "x".repeat(300 * 1024));
    writeFileSync(small, "hello\n");
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  function ev(canonicalName, input, extra = {}) {
    return { event: "PreToolUse", agent: "claude-code", sessionId: "s1", cwd: dir, tool: { name: canonicalName, canonicalName, input }, ...extra };
  }
  const bash = (command, row = CC, deny = []) => decide(ev("Bash", { command }), row, deny);
  // Owner decision 2026-10-20 (D-M7-RR-1): size-guess denies run only on rows with no replace (CODEX here).
  const bashNoReplace = (command, deny = []) => bash(command, CODEX, deny);

  // §6.3: [command, expected kind, deny kind or null]
  const CURL = "curl -s https://x.io/a.json";
  const GOLDEN = [
    [CURL, "deny", "curl"],
    ["curl -sL -o out.bin https://x.io/f", "allow-or-hint", null],
    ["curl -s https://x.io | head -c 200", "allow-or-hint", null],
    ['git log --grep="curl"', "allow-or-hint", null],
    ["cat <<EOF\ncurl -s https://x.io/a.json\nEOF", "allow-or-hint", null],
    [`npm ci && ${CURL} && npm test`, "deny", "curl"],
    ["./gradlew build", "deny", "build"],
    [`sudo ${CURL}`, "deny", "curl"],
    [`env FOO=1 ${CURL}`, "deny", "curl"],
    [`time ${CURL}`, "deny", "curl"],
    [`nice -n 10 ${CURL}`, "deny", "curl"],
    [`timeout 5 ${CURL}`, "deny", "curl"],
    ["echo url | xargs curl -s", "deny", "curl"],
    [`command ${CURL}`, "deny", "curl"],
    [`bash -c "${CURL}"`, "deny", "curl"],
    [`sh -c "${CURL}"`, "deny", "curl"],
    [`echo "$(${CURL})"`, "deny", "curl"],
    ["echo `" + CURL + "`", "deny", "curl"],
    ["curl -s https://x.io/a.json | jq '.data'", "allow-or-hint", null],
    ["curl -s https://x.io/a.json | jq 'length'", "allow-or-hint", null],
    ["[[ -f a.txt ]] && echo ok", "allow-or-hint", null],
    ["echo $((1+1))", "allow-or-hint", null],
    [`deploy() { ${CURL}; }; deploy`, "deny", "curl"],
    [`case "$1" in x) ${CURL};; esac`, "deny", "curl"],
  ];

  for (const [cmd, want, kind] of GOLDEN) {
    test(`§6.3 golden: ${JSON.stringify(cmd)}`, () => {
      const d = bashNoReplace(cmd);
      if (want === "deny") {
        assert.equal(d.kind, "deny");
        assert.equal(d.reason, denyMessage(kind, cmd, CODEX));
      } else assert.notEqual(d.kind, "deny", JSON.stringify(d));
    });
  }

  test("§6.3 golden: WebFetch of a claude.ai artifact URL is allowed (GP3/webfetch-allow-claude-ai-artifacts)", () => {
    for (const url of ["https://claude.ai/public/artifacts/abc", "https://x.claude.site/a", "https://a.claudeusercontent.com/b"]) {
      assert.deepEqual(decide(ev("WebFetch", { url }), CC, []), { kind: "allow" });
    }
    for (const url of ["https://example.com/a", "https://claude.ai.evil.io/x", "https://notclaude.ai/x"]) {
      const d = decide(ev("WebFetch", { url }), CC, []);
      assert.equal(d.kind, "deny");
      assert.equal(d.reason, denyMessage("webfetch", url, CC));
      assert.ok(d.reason.includes(CC.toolNamePrefix + "ctx_index, then " + CC.toolNamePrefix + "ctx_search"));
    }
  });

  test("§6.3 / DECISIONS-r8 Read-deny case 1: unranged Read over OUTPUT_CAP is denied", () => {
    const d = decide(ev("Read", { file_path: big }), CC, []);
    assert.deepEqual(d, { kind: "deny", reason: READ_DENY_MESSAGE(big, 300 * 1024, CC.toolNamePrefix) });
  });
  test("Read-deny case 2: ranged Read over OUTPUT_CAP is never denied", () => {
    for (const input of [{ file_path: big, offset: 1 }, { file_path: big, limit: 200 }, { file_path: big, offset: 0, limit: 10 }]) {
      assert.deepEqual(decide(ev("Read", input), CC, []), { kind: "allow" }); // D-M7-RR-2: no Read hint
    }
  });
  test("Read-deny case 3: unbounded one-file shell dump over OUTPUT_CAP is denied (no Read tool host)", () => {
    const p = big.split(sep).join("/"); // shell spelling of the path; "\\" is an escape in Bash
    for (const cmd of [`cat ${p}`, `head ${p}`, `tail ${p}`, `sed -n p ${p}`, `less ${p}`, `jq . ${p}`, `bat ${p}`, `more ${p}`, "cat big.log"]) {
      const d = bash(cmd, CODEX);
      assert.deepEqual(d, { kind: "deny", reason: READ_DENY_MESSAGE(big, 300 * 1024, CODEX.toolNamePrefix) }, cmd);
    }
  });
  test("Read-deny case 4: bounded shell dump is never denied", () => {
    for (const cmd of ["tail -c 200 big.log", "head -n 20 big.log", "tail -n 20 big.log", "head -20 big.log", "sed -n '1,20p' big.log", "cat small.txt"]) {
      assert.notEqual(bash(cmd, CODEX).kind, "deny", cmd);
    }
    assert.notEqual(bash("cat big.log", CC).kind, "deny"); // host with a Read tool: no shell-dump rule
    assert.notEqual(decide(ev("Read", { file_path: small }), CC, []).kind, "deny");
  });
  // #1517 (codex, 2.2.20): on a 405264 B file `cat big.txt` is denied, but `head -c 500000 big.txt` and
  // `tail -c 500000 big.txt` were allowed and put the whole file in context; so were `tail -c +1` and `head -c -1`.
  // A byte count is a bound only as an unsigned integer <= OUTPUT_CAP, as headBounded and D-M3-E1-5 say for a pipe sink.
  test("[#1517] Read-deny case 5: a head/tail byte count over OUTPUT_CAP, or a signed one, is a whole-file dump and is denied as cat is", () => {
    const want = { kind: "deny", reason: READ_DENY_MESSAGE(big, 300 * 1024, CODEX.toolNamePrefix) };
    for (const cmd of ["head -c 500000 big.log", "tail -c 500000 big.log", "tail -c +1 big.log", "head -c -1 big.log",
      "head --bytes=999999 big.log", "head -c500000 big.log", `tail -c ${OUTPUT_CAP + 1} big.log`, `head --bytes ${OUTPUT_CAP + 1} big.log`]) {
      assert.deepEqual(bash(cmd, CODEX), want, cmd);
    }
    for (const cmd of [`head -c ${OUTPUT_CAP} big.log`, "tail -c 200 big.log", "head -c200 big.log", "head --bytes=100 big.log", "tail --bytes 100 big.log"]) {
      assert.notEqual(bash(cmd, CODEX).kind, "deny", cmd);
    }
  });
  test("Read path keys: Gemini/Qwen absolute_path", () => {
    assert.equal(decide(ev("Read", { absolute_path: big }), getAdapter("qwen"), []).kind, "deny");
  });

  test("§6.3 golden: echo \"unterminated -> ParseError, Q4 verdict", () => {
    assert.notEqual(bash('echo "unterminated').kind, "deny"); // no user rule could match
    // step 3 sees the whole text first: a rule on the first command is a plain user deny
    assert.deepEqual(bash('echo "unterminated', CC, ["Bash(echo:*)"]), { kind: "deny", reason: USER_DENY_REASON_PREFIX + "Bash(echo:*)" });
    assert.deepEqual(bash('ls; rm -rf / "x', CC, ["Bash(rm -rf:*)"]), { kind: "deny", reason: prefixToolNames(PARSE_ERROR_DENY_LINE, CC.toolNamePrefix) });
  });

  test("V8: 10 curl, 10 wget, 5 build commands -> 25/25 deny", () => {
    const cmds = [];
    for (let i = 0; i < 10; i++) cmds.push(`curl -s https://api.example.com/v1/items?page=${i}`);
    for (let i = 0; i < 10; i++) cmds.push(`wget -qO- https://data.example.com/dump-${i}.json`);
    cmds.push("./gradlew build", "gradle test", "mvn package", "./mvnw verify", "sbt compile");
    let denied = 0;
    for (const c of cmds) if (bashNoReplace(c).kind === "deny") denied++;
    assert.equal(denied, 25);
  });

  test("inline HTTP is denied with kind http", () => {
    const cmd = `node -e "fetch('https://x.io').then(r=>r.text()).then(console.log)"`;
    assert.deepEqual(bashNoReplace(cmd), { kind: "deny", reason: denyMessage("http", cmd, CODEX) });
    const py = `python3 -c "import requests; print(requests.get('https://x.io').text)"`;
    assert.equal(bashNoReplace(py).reason, denyMessage("http", py, CODEX));
  });

  test("#166: curl to a file that is not silent, or is verbose, is denied", () => {
    assert.equal(bashNoReplace("curl -o out.bin https://x.io/f").kind, "deny");
    assert.equal(bashNoReplace("curl -s -v -o out.bin https://x.io/f").kind, "deny");
    assert.notEqual(bashNoReplace("curl -s -o out.bin https://x.io/f").kind, "deny");
  });

  test("deny message: intent from description, tool prefix from the row", () => {
    const d = decide(ev("Bash", { command: CURL, description: "get items" }), CODEX, []);
    assert.equal(d.reason, denyMessage("curl", CURL, CODEX, "get items"));
    const lines = d.reason.split("\n");
    assert.equal(lines[2], "Tool: " + CODEX.toolNamePrefix + "ctx_execute");
    assert.deepEqual(JSON.parse(lines[3]), { language: "shell", code: CURL, intent: "get items" });
  });

  test("user deny is first, for Bash segments, Read and ctx_execute", () => {
    assert.deepEqual(bash("ls && rm -rf /tmp/x", CC, ["Bash(rm -rf:*)"]), { kind: "deny", reason: USER_DENY_REASON_PREFIX + "Bash(rm -rf:*)" });
    assert.deepEqual(bash("sudo rm -rf /tmp/x", CC, ["Bash(rm -rf:*)"]), { kind: "deny", reason: USER_DENY_REASON_PREFIX + "Bash(rm -rf:*)" });
    assert.equal(bash(CURL, CC, ["Bash(curl:*)"]).reason, USER_DENY_REASON_PREFIX + "Bash(curl:*)"); // before the curl rule
    const r = decide(ev("ctx_execute", { language: "shell", code: "rm -rf /tmp/x" }), CC, ["Bash(rm -rf:*)"]);
    assert.equal(r.kind, "deny");
    // E1: newline/CR does not bypass a rule
    assert.equal(bash("ls\nrm -rf /tmp/x", CC, ["Bash(rm -rf:*)"]).kind, "deny");
    assert.equal(bash("ls\rrm -rf /tmp/x", CC, ["Bash(rm -rf:*)"]).kind, "deny");
  });

  test("D-DENY-SHELL-LANG-1: a ctx_execute language that runs as a shell gets the Bash rules", () => {
    const rules = ["Bash(rm -rf:*)"];
    for (const language of ["shell", "bash", "sh", "zsh", "dash", "ksh", "fish", "/bin/bash", "BASH", "bash.exe"]) {
      assert.deepEqual(decide(ev("ctx_execute", { language, code: "rm -rf ./dummy" }), CC, rules), { kind: "deny", reason: USER_DENY_REASON_PREFIX + "Bash(rm -rf:*)" }, language);
    }
    // D-1433-DENY-CODE-1, #1470: other languages get the rules on the code text, no shell parse; a rule matches a
    // command that starts at any word start in the text, so a command inside a string is matched too.
    for (const language of ["python", "javascript", "typescript", "powershell", "bashful"]) {
      assert.deepEqual(decide(ev("ctx_execute", { language, code: "print('rm -rf ./dummy')" }), CC, rules), { kind: "deny", reason: USER_DENY_REASON_PREFIX + "Bash(rm -rf:*)" }, language);
    }
  });

  test("D-DENY-SEGMENTS-1: ctx_execute shell code and ctx_batch commands are checked per segment, like Bash", () => {
    const rules = ["Bash(rm -rf:*)"];
    const want = { kind: "deny", reason: USER_DENY_REASON_PREFIX + "Bash(rm -rf:*)" };
    for (const code of ["true; rm -rf /tmp/d", "cd d && rm -rf x", 'sh -c "rm -rf x"', "sudo rm -rf x", "echo $(rm -rf x)", "ls\nrm -rf x", 'ls; rm -rf / "x']) {
      assert.equal(bash(code, CC, rules).kind, "deny", code);
      assert.deepEqual(decide(ev("ctx_execute", { language: "shell", code }), CC, rules), want, code);
      assert.deepEqual(decide(ev("ctx_batch", { commands: ["ls", code] }), CC, rules), want, code);
    }
    assert.equal(decide(ev("ctx_batch", { commands: ["ls -la", "echo rm -rf x"] }), CC, rules).kind, "allow");
    assert.equal(decide(ev("ctx_execute", { language: "shell", code: "git status && ls" }), CC, rules).kind, "allow");
  });

  test("D-DENY-LINEAR-1: a long ctx_batch command is scanned in linear time and a later denied command is still denied", () => {
    const rules = ["Bash(rm:*)", "Bash(curl:*)", "Bash(wget:*)", "Bash(sudo:*)", "Bash(git push:*)"];
    const pad = "echo" + " a".repeat(64 * 1024);
    const t = performance.now();
    const d = decide(ev("ctx_batch", { commands: [pad, "rm -rf dummy"] }), CC, rules);
    const ms = performance.now() - t;
    assert.deepEqual(d, { kind: "deny", reason: USER_DENY_REASON_PREFIX + "Bash(rm:*)" });
    assert.ok(ms < 2000, `deny check took ${Math.round(ms)} ms on 128K chars`);
    // many segments must not overflow the stack (a throw would fall back to allow for ctx_* tools)
    const many = "a;".repeat(200 * 1000) + "rm x";
    assert.equal(decide(ev("ctx_execute", { language: "shell", code: many }), CC, rules).kind, "deny");
  });

  test("D-DENY-LINEAR-1: the linear matcher keeps the prefix-rule and glob results", () => {
    const m = (text, rule) => matchesAnyDenyPattern(text, [rule]) !== null;
    assert.ok(m("rm", "Bash(rm:*)"));
    assert.ok(m("rm -rf x", "Bash(rm:*)"));
    assert.ok(!m("rmdir x", "Bash(rm:*)"));
    assert.ok(m("git push origin main", "Bash(git push:*)"));
    assert.ok(!m("git pushx", "Bash(git push:*)"));
    assert.ok(m("npm run build", "Bash(npm run *)"));
    assert.ok(!m("npm test", "Bash(npm run *)"));
    assert.ok(m("rm -rf /", "Bash(rm -rf /)"));
    assert.ok(!m("rm -rf /x", "Bash(rm -rf /)"));
    assert.ok(m("ab x", "Bash(a?:*)"));
    assert.ok(!m("a x", "Bash(a?:*)"));
    assert.ok(m("foo bar baz qux", "Bash(*bar*:*)"));
    assert.ok(m("x\ty", "Bash(x:*)"));
  });

  test("E2: unreadable policy fails closed only with the env flag", () => {
    const saved = process.env[REQUIRE_SECURITY_ENV];
    const savedWrite = process.stderr.write;
    process.stderr.write = () => true;
    try {
      process.env[REQUIRE_SECURITY_ENV] = "1";
      assert.deepEqual(bash("ls", CC, null), { kind: "deny", reason: prefixToolNames(POLICY_UNREADABLE_LINE, CC.toolNamePrefix) });
      delete process.env[REQUIRE_SECURITY_ENV];
      assert.notEqual(bash("ls", CC, null).kind, "deny");
    } finally {
      process.stderr.write = savedWrite;
      if (saved === undefined) delete process.env[REQUIRE_SECURITY_ENV]; else process.env[REQUIRE_SECURITY_ENV] = saved;
    }
  });

  test("D-M7-RR-2: no hint on any PreToolUse: bounded and unbounded Bash, PowerShell, Grep, Read, other MCP", () => {
    for (const row of [CC, CODEX]) {
      for (const c of ["pwd", "whoami", "git status", "node --version", "rm a.txt", "mv a b", "cp a b", "ls -la", "rm -v a.txt", "pwd > out.txt", "git log", "npm test"]) {
        assert.deepEqual(bash(c, row), { kind: "allow" }, row.id + " " + c);
      }
    }
  });

  test("GP3/powershell-same-decision-as-bash", () => {
    const ps = decide(ev("PowerShell", { command: "Get-ChildItem -Recurse" }), CC, []);
    const sh = bash("ls -R");
    assert.deepEqual(ps, sh);
    assert.deepEqual(ps, { kind: "allow" });
  });

  test("Grep, other MCP, own MCP tools and unknown tools are allowed with no hint (D-M7-RR-2)", () => {
    assert.deepEqual(decide(ev("Grep", { pattern: "x" }), CC, []), { kind: "allow" });
    assert.deepEqual(decide(ev("mcp:github:get_file", {}), CODEX, []), { kind: "allow" });
    assert.deepEqual(decide(ev("mcp:github:get_file", {}), CC, []), { kind: "allow" });
    assert.deepEqual(decide(ev("mcp:context-mode:ctx_stats", {}), CC, []), { kind: "allow" });
    assert.deepEqual(decide(ev("Edit", { file_path: big }), CC, []), { kind: "allow" });
    assert.deepEqual(decide(ev("Read", { file_path: small }), CC, []), { kind: "allow" });
  });

  test("D-M7-RR-1: a replace row (claude-code, pi) drops the Bash size-guess denies on the main agent", () => {
    const sizeGuess = [CURL, "wget -qO- https://data.example.com/d.json", "./gradlew build", "mvn package",
      `node -e "fetch('https://x.io').then(r=>r.text()).then(console.log)"`];
    for (const cmd of sizeGuess) {
      assert.deepEqual(bash(cmd, CC), { kind: "allow" }, cmd);
      assert.equal(bash(cmd, CODEX).kind, "deny", "no replace: one path, unchanged (ADR-0001) " + cmd);
    }
    const PI = getAdapter("pi");
    assert.deepEqual(decide({ ...ev("Bash", { command: CURL }), agent: "pi" }, PI, []), { kind: "allow" });
  });

  test("D-M7-RR-1: subagent calls keep the size-guess denies (ADR-0016 case A/B/C)", () => {
    const d = decide(ev("Bash", { command: CURL }, { agentId: "sub-1", agentType: "sheller" }), CC, []);
    assert.deepEqual(d, { kind: "deny", reason: denyMessage("curl", CURL, CC) });
  });

  test("D-M7-RR-1: kept on a replace row: user deny, parse-error deny, Read deny, WebFetch deny", () => {
    assert.deepEqual(bash(CURL, CC, ["Bash(curl:*)"]), { kind: "deny", reason: USER_DENY_REASON_PREFIX + "Bash(curl:*)" });
    assert.deepEqual(bash('ls; rm -rf / "x', CC, ["Bash(rm -rf:*)"]), { kind: "deny", reason: prefixToolNames(PARSE_ERROR_DENY_LINE, CC.toolNamePrefix) });
    assert.deepEqual(decide(ev("Read", { file_path: big }), CC, []), { kind: "deny", reason: READ_DENY_MESSAGE(big, 300 * 1024, CC.toolNamePrefix) });
    assert.equal(decide(ev("WebFetch", { url: "https://example.com/a" }), CC, []).kind, "deny");
  });

  test("rule order (T-ROUTE): user deny beats the Read deny", () => {
    const rule = `Read(${big.split(sep).join("/")})`; // deny globs use "/" on every OS
    const r = decide(ev("Read", { file_path: big }), CC, [rule]);
    assert.equal(r.reason, USER_DENY_REASON_PREFIX + rule);
  });

  test("decide never returns replace", () => {
    for (const [cmd] of GOLDEN) assert.notEqual(bash(cmd).kind, "replace");
  });

  test("B2: drafts.md deny-* blocks equal the code's text (hint-* blocks retired, D-M7-RR-2)", () => {
    const md = readFileSync(new URL("../docs/architecture/prompt-drafts.md", import.meta.url), "utf8");
    const block = (id) => {
      const at = md.indexOf(`<!-- id: ${id} -->`);
      assert.ok(at >= 0, id);
      const open = md.indexOf("```text\n", at) + "```text\n".length;
      return md.slice(open, md.indexOf("\n```", open));
    };
    const row = { toolNamePrefix: "{prefix}" };
    for (const k of ["curl", "http", "build"]) assert.equal(block("deny-" + k), denyMessage(k, "{command}", row, "{intent}"));
    assert.equal(block("deny-webfetch"), denyMessage("webfetch", "{url}", row));
    assert.equal(block("deny-read"), READ_DENY_MESSAGE("{path}", "{size}"));
    assert.ok(OUTPUT_CAP > 0);
  });

  // #1663 D-1663-WEBFETCH-LINE-1: the instructions named the Read deny only, so an agent met the WebFetch deny by calling it.
  // The first tool the deny names is the one the instructions name; the text is not longer than the 2.2.26 one (506 chars).
  test("[#1663] the instructions name both denies, WebFetch and a large Read, each with the tool to call", () => {
    const text = readFileSync(new URL("../src/prompt/instructions.md", import.meta.url), "utf8");
    const d = decide({ event: "PreToolUse", agent: "opencode", sessionId: "s", cwd: tmpdir(), tool: { name: "webfetch", canonicalName: "WebFetch", input: { url: "https://example.com/" } } }, getAdapter("opencode"), []);
    assert.equal(d.kind, "deny");
    assert.ok(d.reason.indexOf("ctx_index") >= 0 && d.reason.indexOf("ctx_index") < d.reason.indexOf("ctx_search"), d.reason);
    assert.ok(text.includes("WebFetch is denied: call ctx_index."), text);
    assert.ok(text.includes("A large file's Read is denied: "), text);
    assert.ok(text.length <= 506, text.length + " chars");
  });

  // D-CDX-CAT-1: live Codex 0.156.1 (codex exec + fake provider) sends exec_command as tool_name "Bash"; the model
  // wraps the cat in a chain or a zsh -lc. Each unbounded one-file dump that reaches stdout is denied, as for one command.
  test("D-CDX-CAT-1: a chained or zsh-wrapped unbounded dump over OUTPUT_CAP is denied on a no-Read host", () => {
    const p = big.split(sep).join("/");
    const want = { kind: "deny", reason: READ_DENY_MESSAGE(big, 300 * 1024, CODEX.toolNamePrefix) };
    for (const cmd of [`cd ${dir.split(sep).join("/")} && cat big.log`, "cat big.log; echo done", "ls && cat big.log", "echo ---; cat big.log",
      `zsh -lc "cat ${p}"`, `/bin/zsh -lc 'cat big.log'`, "true || cat big.log"]) {
      assert.deepEqual(bash(cmd, CODEX), want, cmd);
    }
  });
  // #1388: `rtk proxy` / `rtk bypass` ran a 219,600-byte cat with no deny while the plain cat was denied (Codex, rtk 1.2.0).
  test("#1388: an rtk proxy / bypass dump over OUTPUT_CAP is denied as the plain cat; bounded and small reads are not", () => {
    const want = { kind: "deny", reason: READ_DENY_MESSAGE(big, 300 * 1024, CODEX.toolNamePrefix) };
    for (const cmd of ["rtk proxy cat big.log", "rtk proxy /bin/cat big.log", "rtk bypass cat big.log", "rtk bypass --skip-env -- cat big.log",
      `zsh -lc 'rtk proxy cat big.log'`, "ls && rtk proxy cat big.log"]) {
      assert.deepEqual(bash(cmd, CODEX), want, cmd);
    }
    for (const cmd of ["rtk proxy head -n 5 big.log", "rtk bypass --skip-env -- head -n 5 big.log", "rtk proxy cat big.log | grep x",
      "rtk proxy cat small.txt", "rtk bypass cat small.txt", "rtk cat big.log", "rtk gain"]) {
      assert.notEqual(bash(cmd, CODEX).kind, "deny", cmd);
    }
  });
  test("D-CDX-CAT-1: a dump that feeds a pipe, a file or a bound is not denied; claude-code (Read tool) is unchanged", () => {
    for (const cmd of ["cat big.log | grep x", "cat big.log | head -n 5", "cat big.log > /dev/null", "cat big.log | wc -l; ls", "ls && head -n 3 big.log", "cat small.txt && ls"]) {
      assert.notEqual(bash(cmd, CODEX).kind, "deny", cmd);
    }
    assert.notEqual(bash("ls && cat big.log", CC).kind, "deny");
  });

  // D-PWSH-DUMP-1: Codex 0.166 runs commands in PowerShell on Windows. The tester's `Get-Content application.log`
  // (371,243 bytes) ran with no deny while the plain and chained cat were denied. Same deny text and redirect as cat.
  const psWant = () => ({ kind: "deny", reason: READ_DENY_MESSAGE(big, 300 * 1024, CODEX.toolNamePrefix) });
  let bigq;
  before(() => { bigq = big.split(sep).join("/"); });
  test("D-PWSH-DUMP-1: an unbounded Get-Content / gc / type / cat of a large file is denied (tester repro)", () => {
    for (const cmd of ["cat big.log", "Get-Content big.log", "get-content big.log", "GET-CONTENT big.log", "gc big.log", "type big.log",
      "Get-Content -Path big.log", "Get-Content -LiteralPath big.log", "Get-Content -Path:big.log", "Get-Content -Pa big.log", "gc big.log -Raw", "Get-Content big.log -Encoding UTF8",
      "Get-Content -Raw -Encoding utf8 -Path big.log", "Get-Content 'big.log'", 'Get-Content "big.log"', "Get-Content big.log -ReadCount 100",
      `Get-Content '${bigq}'`, `Get-Content -LiteralPath "${bigq}" -Raw`, "Get-Content big.log 2>&1", "Get-Content big.log | Out-String",
      "Get-Content big.log | Write-Output", "Get-Content big.log | Out-Host", "ls; Get-Content big.log", "ls && Get-Content big.log",
      `cd ${dir.split(sep).join("/")}; Get-Content big.log`, "cat -Raw big.log", "cat -Path big.log", "type -Path big.log"]) {
      assert.deepEqual(bash(cmd, CODEX), psWant(), cmd);
    }
  });
  test("D-PWSH-DUMP-1: a bounded, filtered, redirected or small PowerShell read is not denied", () => {
    for (const cmd of ["Get-Content big.log -TotalCount 3", "Get-Content big.log -Head 5", "gc big.log -First 5", "Get-Content big.log -Tail 20", "Get-Content -Path big.log -Last 7",
      "Get-Content big.log -Tail:20", "Get-Content big.log -TotalCount:3 -Raw", "Get-Content -TotalCount 3 big.log", "gc -Tail 3 -Path big.log", "cat big.log -TotalCount 3", "type big.log -Head 3",
      "Get-Content big.log | Select-Object -First 5", "Get-Content big.log | Select-String error", "gc big.log | Select-Object -Last 5",
      "Get-Content big.log | Measure-Object -Line", "Get-Content big.log > out.txt", "Get-Content big.log | Out-File out.txt",
      "Get-Content small.txt", "gc small.txt -Raw", "type small.txt", "Get-Content small.txt | Out-String", "Get-Content missing.log", "Get-Content",
      "Get-Content big.log, small.txt", "Get-Content *.log", "Get-ChildItem big.log", "Get-Item big.log"]) {
      assert.notEqual(bash(cmd, CODEX).kind, "deny", cmd);
    }
  });
  test("D-PWSH-DUMP-1: [IO.File]::ReadAllText / ReadAllLines / ReadAllBytes of a large file is denied, a small or bounded one is not", () => {
    for (const cmd of ["[IO.File]::ReadAllText('big.log')", "[System.IO.File]::ReadAllText('big.log')", '[System.IO.File]::ReadAllText("big.log")', "[io.file]::readalltext('big.log')",
      "[IO.File]::ReadAllLines('big.log')", "[IO.File]::ReadAllBytes('big.log')", `[IO.File]::ReadAllText('${bigq}')`, "ls; [IO.File]::ReadAllText('big.log')"]) {
      assert.deepEqual(bash(cmd, CODEX), psWant(), cmd);
    }
    for (const cmd of ["[IO.File]::ReadAllText('small.txt')", "[IO.File]::ReadAllText('big.log') | Select-Object -First 5", "[IO.File]::ReadAllLines('big.log') | Select-Object -First 5",
      "[IO.File]::ReadAllText('big.log').Substring(0,100)", "[IO.File]::ReadAllLines('big.log')[0..9]", "[IO.File]::ReadLines('big.log') | Select-Object -First 5", "[IO.File]::Exists('big.log')"]) {
      assert.notEqual(bash(cmd, CODEX).kind, "deny", cmd);
    }
  });
  test("D-PWSH-DUMP-1: a PowerShell or cmd script string is unwrapped, as bash -c is", () => {
    for (const cmd of [`powershell -NoProfile -Command "Get-Content '${bigq}'"`, `pwsh -c "Get-Content big.log"`, `powershell.exe -NoProfile -NonInteractive -Command "gc big.log -Raw"`,
      `pwsh -Command "ls; Get-Content big.log"`, "cmd /c type big.log", "cmd.exe /d /s /c \"type big.log\"", "cmd /c cat big.log"]) {
      assert.deepEqual(bash(cmd, CODEX), psWant(), cmd);
    }
    for (const cmd of [`pwsh -Command "Get-Content big.log -TotalCount 3"`, `powershell -Command "Get-Content big.log | Select-Object -First 5"`, "cmd /c type small.txt", `pwsh -Command "Get-Content small.txt"`]) {
      assert.notEqual(bash(cmd, CODEX).kind, "deny", cmd);
    }
  });
  test("D-PWSH-DUMP-1: a PowerShell dump on a Read-tool replace row (claude-code) still runs and PostToolUse replaces it", () => {
    assert.notEqual(bash("Get-Content big.log", CC).kind, "deny");
    assert.notEqual(bash("ls; Get-Content big.log", CC).kind, "deny");
  });
  // D-CC-PWSH-1 (#1212): Claude Code's PowerShell tool decodes to canonical Bash, so the subagent size-guess denies
  // and the dump check see it the same way as Bash. A main-agent PowerShell dump runs and PostToolUse replaces it.
  test("D-CC-PWSH-1 (#1212): a Claude Code subagent PowerShell curl / Invoke-WebRequest gets the same ctx_execute deny as Bash", () => {
    const sub = { agentId: "sub-1", agentType: "sheller" };
    const ps = (command) => decide({ ...ev("Bash", { command }, sub), tool: { name: "PowerShell", canonicalName: "Bash", input: { command } } }, CC, []);
    for (const cmd of ["curl https://example.com/a.json"]) {
      assert.deepEqual(ps(cmd), decide(ev("Bash", { command: cmd }, sub), CC, []), cmd);
      assert.deepEqual(ps(cmd), { kind: "deny", reason: denyMessage("curl", cmd, CC) }, cmd);
    }
    assert.notEqual(ps("Get-Content big.log -TotalCount 2").kind, "deny");
  });
  test("D-PWSH-DUMP-1: the PowerShell word reader keeps backslashes, honours quotes and the backtick, and stops at a pipe or redirect", () => {
    assert.deepEqual(psWords("Get-Content C:\\logs\\app.log -Raw"), ["Get-Content", "C:\\logs\\app.log", "-Raw"]);
    assert.deepEqual(psWords("Get-Content 'C:\\a b\\x.log' -TotalCount 3"), ["Get-Content", "C:\\a b\\x.log", "-TotalCount", "3"]);
    assert.deepEqual(psWords('Get-Content "C:\\a b\\x.log"'), ["Get-Content", "C:\\a b\\x.log"]);
    assert.deepEqual(psWords("Get-Content C:\\a` b\\x.log"), ["Get-Content", "C:\\a b\\x.log"]);
    assert.deepEqual(psWords("Get-Content 'it''s.log'"), ["Get-Content", "it's.log"]);
    assert.deepEqual(psWords("Get-Content a.log 2>&1"), ["Get-Content", "a.log"]);
    assert.deepEqual(psWords("Get-Content a.log > out.txt"), ["Get-Content", "a.log"]);
    assert.deepEqual(psWords("gc a.log | Select-Object -First 5"), ["gc", "a.log"]);
    assert.deepEqual(psWords("[IO.File]::ReadAllText('C:\\a b.log')"), ["[IO.File]::ReadAllText", "C:\\a b.log"]);
  });
  test("D-PWSH-DUMP-1: Windows paths with a drive letter and backslashes are read whole, not as escapes", () => {
    assert.deepEqual(psDump(psWords("Get-Content C:\\logs\\app.log")), { file: "C:\\logs\\app.log", bounded: false });
    assert.deepEqual(psDump(psWords("Get-Content 'C:\\a b\\x.log' -TotalCount 3")), { file: "C:\\a b\\x.log", bounded: true });
    assert.equal(psDump(psWords("Get-Content a.log, b.log")), null);
  });
});

describe("ADR-0008 user deny rules from settings", () => {
  // serial: tests set process.env HOME and CLAUDE_CONFIG_DIR.
  // Unit tests for src/core/policy/user-deny.ts (impl/08 §4.1, §4.2; DECISIONS-r9 E2, V17).
  // readUserDeny(projectDir, agent): string[] | null — null only for a present but unreadable/unparsable file.
  // matchesAnyDenyPattern(text, patterns, subject): first matching raw pattern or null.

  let root, home, proj;
  const saved = { HOME: process.env.HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };

  before(() => {
    root = mkdtempSync(join(tmpdir(), "cm-user-deny-"));
    home = join(root, "home");
    proj = join(root, "proj");
    mkdirSync(home);
    mkdirSync(proj);
    process.env.HOME = home; process.env.USERPROFILE = home;
    delete process.env.CLAUDE_CONFIG_DIR;
  });
  after(() => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(root, { recursive: true, force: true });
  });

  function fresh(name) {
    const h = join(root, name, "home");
    const p = join(root, name, "proj");
    mkdirSync(h, { recursive: true });
    mkdirSync(p, { recursive: true });
    process.env.HOME = h; process.env.USERPROFILE = h;
    return { h, p };
  }
  function writeSettings(dir, file, body) {
    mkdirSync(join(dir, ".claude"), { recursive: true });
    writeFileSync(join(dir, ".claude", file), typeof body === "string" ? body : JSON.stringify(body));
  }

  // ---- readUserDeny (§4.1) ----

  test("[M3] readUserDeny: no deny config file at all -> [] (missing is never an error)", () => {
    const { p } = fresh("none");
    assert.deepEqual(readUserDeny(p, "claude-code"), []);
  });

  test("[M3] readUserDeny: project entries first, then user; raw strings unchanged", () => {
    const { h, p } = fresh("merge");
    writeSettings(p, "settings.local.json", { permissions: { deny: ["Bash(git push:*)"] } });
    writeSettings(p, "settings.json", { permissions: { deny: ["Bash(rm -rf *)", "Read(./x/**)"] } });
    writeSettings(h, "settings.json", { permissions: { deny: ["Read(~/secret/**)", "Bash(rm -rf *)"] } });
    assert.deepEqual(readUserDeny(p, "claude-code"),
      ["Bash(git push:*)", "Bash(rm -rf *)", "Read(./x/**)", "Read(~/secret/**)", "Bash(rm -rf *)"]);
  });

  test("[M3] readUserDeny: a file with no permissions.deny contributes nothing", () => {
    const { h, p } = fresh("nodeny");
    writeSettings(p, "settings.json", { permissions: { allow: ["Bash(ls)"] } });
    writeSettings(h, "settings.json", { model: "x" });
    assert.deepEqual(readUserDeny(p, "claude-code"), []);
  });

  test("[M3] readUserDeny: user settings honour CLAUDE_CONFIG_DIR", () => {
    const { p } = fresh("cfgdir");
    const cfg = join(root, "cfgdir", "cfg");
    mkdirSync(cfg);
    writeFileSync(join(cfg, "settings.json"), JSON.stringify({ permissions: { deny: ["Bash(sudo *)"] } }));
    process.env.CLAUDE_CONFIG_DIR = cfg;
    try {
      assert.deepEqual(readUserDeny(p, "claude-code"), ["Bash(sudo *)"]);
    } finally {
      delete process.env.CLAUDE_CONFIG_DIR;
    }
  });

  test("[M3] GP3 E2 malformed-policy fail-closed: present but unparsable project file -> null, not []", () => {
    const { p } = fresh("bad-json");
    writeSettings(p, "settings.json", "{ \"permissions\": { \"deny\": [\"Bash(rm *)\" ");
    assert.equal(readUserDeny(p, "claude-code"), null);
  });

  test("[M3] GP3 E2 malformed-policy fail-closed: present but unparsable user file -> null", () => {
    const { h, p } = fresh("bad-user");
    writeSettings(h, "settings.json", "not json");
    assert.equal(readUserDeny(p, "claude-code"), null);
  });

  test("[M3] GP3 E2 malformed-policy fail-closed: deny of the wrong shape -> null", () => {
    for (const body of [{ permissions: { deny: "Bash(rm *)" } }, { permissions: { deny: [1] } }, { permissions: "x" }, ["x"]]) {
      const { p } = fresh("shape-" + JSON.stringify(body).length + Math.random().toString(36).slice(2));
      writeSettings(p, "settings.json", body);
      assert.equal(readUserDeny(p, "claude-code"), null, JSON.stringify(body));
    }
  });

  test("[M3] GP3 E2 malformed-policy fail-closed: present but unreadable file -> null", { skip: process.platform === "win32" || process.getuid?.() === 0 }, () => {
    const { p } = fresh("unreadable");
    writeSettings(p, "settings.json", { permissions: { deny: [] } });
    const f = join(p, ".claude", "settings.json");
    chmodSync(f, 0o000);
    try {
      assert.equal(readUserDeny(p, "claude-code"), null);
    } finally {
      chmodSync(f, 0o644);
    }
  });

  test("[M3] GP3 E2: valid policy -> normal list (flag has no effect on reading)", () => {
    const { p } = fresh("valid");
    writeSettings(p, "settings.json", { permissions: { deny: ["Bash(rm -rf *)"] } });
    process.env.CONTEXT_MODE_REQUIRE_SECURITY = "1";
    try {
      assert.deepEqual(readUserDeny(p, "claude-code"), ["Bash(rm -rf *)"]);
    } finally {
      delete process.env.CONTEXT_MODE_REQUIRE_SECURITY;
    }
  });

  test("[M3] readUserDeny: an agent with no deny-config file in the docs -> []", () => {
    const { h, p } = fresh("codex");
    writeSettings(h, "settings.json", { permissions: { deny: ["Bash(rm *)"] } });
    assert.deepEqual(readUserDeny(p, "codex"), []);
  });

  // ---- matchesAnyDenyPattern, Bash (§4.2) ----

  const BASH = { tool: "Bash" };

  test("[M3] matchesAnyDenyPattern Bash: * glob, first match wins, null on no match", () => {
    const pats = ["Bash(git push *)", "Bash(rm -rf *)", "Bash(rm *)"];
    assert.equal(matchesAnyDenyPattern("rm -rf /", pats, BASH), "Bash(rm -rf *)");
    assert.equal(matchesAnyDenyPattern("ls -la", pats, BASH), null);
    assert.equal(matchesAnyDenyPattern("echo rm -rf /", pats, BASH), null, "glob is anchored at both ends");
  });

  test("[M3] matchesAnyDenyPattern Bash: ? is one char; literal otherwise", () => {
    assert.equal(matchesAnyDenyPattern("cat a.txt", ["Bash(cat ?.txt)"], BASH), "Bash(cat ?.txt)");
    assert.equal(matchesAnyDenyPattern("cat ab.txt", ["Bash(cat ?.txt)"], BASH), null);
    assert.equal(matchesAnyDenyPattern("npm test", ["Bash(npm test)"], BASH), "Bash(npm test)");
  });

  test("[M3] matchesAnyDenyPattern Bash: trailing :* is a prefix rule (command alone or command + space + args)", () => {
    const p = ["Bash(git push:*)"];
    assert.equal(matchesAnyDenyPattern("git push", p, BASH), "Bash(git push:*)");
    assert.equal(matchesAnyDenyPattern("git push origin main", p, BASH), "Bash(git push:*)");
    assert.equal(matchesAnyDenyPattern("git pushx", p, BASH), null);
  });

  test("[M3] matchesAnyDenyPattern Bash: * spans newlines (E1: a newline does not hide the tail)", () => {
    assert.equal(matchesAnyDenyPattern("rm -rf /tmp/x\necho done", ["Bash(rm -rf *)"], BASH), "Bash(rm -rf *)");
  });

  test("[M3] matchesAnyDenyPattern: other tools' patterns and non-pattern entries are skipped", () => {
    // A bare tool name is a rule for every call of that tool (D-SEC-READ-MATCH-1 L1); another tool's bare name is skipped.
    const pats = ["Read(//etc/**)", "WebFetch", "Read", "garbage(", "Bash(curl *)"];
    assert.equal(matchesAnyDenyPattern("curl -s x", pats, BASH), "Bash(curl *)");
    assert.equal(matchesAnyDenyPattern("/etc/hosts", ["Bash(/etc/*)"], { tool: "Read", projectDir: "/p" }), null);
  });

  // ---- matchesAnyDenyPattern, Read anchors (DECISIONS-r9 V17) ----

  test("[M3] GP3/v17-read-glob-deny-anchors: Read(//etc/**) matches /etc/hosts -> deny", () => {
    const r = { tool: "Read", projectDir: proj };
    assert.equal(matchesAnyDenyPattern("/etc/hosts", ["Read(//etc/**)"], r), "Read(//etc/**)");
    assert.equal(matchesAnyDenyPattern("/etcx/hosts", ["Read(//etc/**)"], r), null);
  });

  test("[M3] GP3/v17-read-glob-deny-anchors: Read(~/secret/**) matches $HOME/secret/a -> deny", () => {
    process.env.HOME = home; process.env.USERPROFILE = home;
    const r = { tool: "Read", projectDir: proj };
    assert.equal(matchesAnyDenyPattern(join(home, "secret", "a"), ["Read(~/secret/**)"], r), "Read(~/secret/**)");
    assert.equal(matchesAnyDenyPattern(join(home, "public", "a"), ["Read(~/secret/**)"], r), null);
    assert.equal(matchesAnyDenyPattern("/secret/a", ["Read(~/secret/**)"], r), null);
  });

  test("[M3] GP3/v17-read-glob-deny-anchors: Read(./x/**) does not match /x/a -> allow; matches <projectDir>/x/a", () => {
    const r = { tool: "Read", projectDir: proj };
    assert.equal(matchesAnyDenyPattern("/x/a", ["Read(./x/**)"], r), null);
    assert.equal(matchesAnyDenyPattern(join(proj, "x", "a"), ["Read(./x/**)"], r), "Read(./x/**)");
    assert.equal(matchesAnyDenyPattern(join(proj, "y", "a"), ["Read(./x/**)"], r), null);
  });

  test("[M3] matchesAnyDenyPattern Read: path globs (** spans dirs, * and ? stay in one segment)", () => {
    const r = { tool: "Read", projectDir: proj };
    assert.equal(matchesAnyDenyPattern("/a/b/c/.env", ["Read(**/.env)"], r), "Read(**/.env)");
    assert.equal(matchesAnyDenyPattern("/a/b/c.txt", ["Read(/a/*.txt)"], r), null, "* does not cross /");
    assert.equal(matchesAnyDenyPattern("/a/c.txt", ["Read(/a/*.txt)"], r), "Read(/a/*.txt)");
    assert.equal(matchesAnyDenyPattern("/a/c.txt", ["Read(/a/?.txt)"], r), "Read(/a/?.txt)");
    assert.equal(matchesAnyDenyPattern("/a/x/c.txt", ["Read(/a/**/c.txt)"], r), "Read(/a/**/c.txt)");
    assert.equal(matchesAnyDenyPattern("/a/c.txt", ["Read(/a/**/c.txt)"], r), "Read(/a/**/c.txt)", "**/ also matches zero dirs");
  });

  test("[M3] matchesAnyDenyPattern: many stars stay fast (memoized walk)", () => {
    const text = "a".repeat(4000);
    const t0 = Date.now();
    assert.equal(matchesAnyDenyPattern(text, ["Bash(*a*a*a*a*a*a*a*a*b)"], BASH), null);
    assert.ok(Date.now() - t0 < 2000);
  });

  // #1465: permissions.ask rules reach ctx_execute and ctx_batch; Claude Code shows its ask prompt.
  test("D-ASK-1 (#1465): an ask rule gives permissionDecision ask; deny wins over ask; no rule stays allow", async () => {
    const MCP = "mcp__plugin_context-mode_context-mode__";
    const run = async (name, permissions, tool, tool_input) => {
      const { h, p } = fresh(name);
      if (permissions) writeSettings(h, "settings.json", { permissions });
      const env = { HOME: h, USERPROFILE: h, PATH: process.env.PATH, CLAUDE_PROJECT_DIR: p };
      const out = await handleHook("claude-code", { hook_event_name: "PreToolUse", session_id: "s-1465", cwd: p, tool_name: MCP + tool, tool_input }, env);
      return out.stdout === "" ? { decision: "allow" } : { decision: JSON.parse(out.stdout).hookSpecificOutput?.permissionDecision, reason: JSON.parse(out.stdout).hookSpecificOutput?.permissionDecisionReason };
    };
    const exec = ["ctx_execute", { language: "shell", code: "rm -rf /tmp/x" }];
    const batch = ["ctx_batch", { commands: ["ls", "rm -rf /tmp/x"] }];
    for (const [tool, input] of [exec, batch]) {
      assert.equal((await run("ask-" + tool, { ask: ["Bash(rm:*)"] }, tool, input)).decision, "ask", tool + " ask rule");
      assert.equal((await run("both-" + tool, { deny: ["Bash(rm:*)"], ask: ["Bash(rm:*)"] }, tool, input)).decision, "deny", tool + " deny wins");
      assert.equal((await run("none-" + tool, null, tool, input)).decision, "allow", tool + " no rule");
      assert.equal((await run("other-" + tool, { ask: ["Bash(curl:*)"] }, tool, input)).decision, "allow", tool + " ask rule not matching");
    }
  });

  // #1470 (a): Claude Code reads each settings file on its own; a file that does not parse is skipped and the rules of
  // the files that parse still apply. null (the E2 REQUIRE_SECURITY path) only when no present file could be read.
  test("#1470: a settings file that does not parse is skipped; the rules of the other files still apply", () => {
    const { h, p } = fresh("1470-skip");
    writeSettings(p, "settings.local.json", '{ "permissions": { "allow": ["Bash(ls)"], }, }');
    writeSettings(p, "settings.json", { permissions: { deny: ["Bash(sudo *)"], ask: ["Bash(npm publish:*)"] } });
    writeSettings(h, "settings.json", { permissions: { deny: ["Bash(rm:*)"], ask: ["Bash(git push:*)"] } });
    assert.deepEqual(readUserRules(p, "claude-code"), { deny: ["Bash(sudo *)", "Bash(rm:*)"], ask: ["Bash(npm publish:*)", "Bash(git push:*)"] });
    assert.deepEqual(readUserDeny(p, "claude-code"), ["Bash(sudo *)", "Bash(rm:*)"]);
    const { h: h2, p: p2 } = fresh("1470-shape");
    writeSettings(p2, "settings.json", { permissions: { deny: "Bash(rm *)" } });
    writeSettings(h2, "settings.json", { permissions: { deny: ["Bash(rm:*)"] } });
    assert.deepEqual(readUserDeny(p2, "claude-code"), ["Bash(rm:*)"], "a file of the wrong shape is skipped too");
    const { h: h3, p: p3 } = fresh("1470-allbad");
    writeSettings(p3, "settings.local.json", "{,}");
    writeSettings(h3, "settings.json", "not json");
    assert.equal(readUserDeny(p3, "claude-code"), null, "no present file could be read");
  });

  // #1470 (a) + (b) through the real hook: Claude Code PreToolUse payload, MCP tool name, settings in a temp HOME.
  test("#1470: real hook: deny and ask rules apply past a bad settings.local.json and inside non-shell code", async () => {
    const MCP = "mcp__plugin_context-mode_context-mode__";
    const RULES = { deny: ["Bash(rm:*)"], ask: ["Bash(git push:*)"] };
    const run = async (name, tool, tool_input, badLocal = false) => {
      const { h, p } = fresh(name);
      writeSettings(h, "settings.json", { permissions: RULES });
      if (badLocal) writeSettings(p, "settings.local.json", '{ "permissions": { "allow": ["Bash(ls)"], }, }');
      const env = { HOME: h, USERPROFILE: h, PATH: process.env.PATH, CLAUDE_PROJECT_DIR: p };
      const savedWrite = process.stderr.write;
      process.stderr.write = () => true;
      let out;
      try {
        out = await handleHook("claude-code", { hook_event_name: "PreToolUse", session_id: "s-1470", cwd: p, tool_name: MCP + tool, tool_input }, env);
      } finally {
        process.stderr.write = savedWrite;
      }
      return out.stdout === "" ? "allow" : JSON.parse(out.stdout).hookSpecificOutput?.permissionDecision;
    };
    const PUSH = "git push origin main";
    const RM = "rm -rf /tmp/x";
    const rows = [
      // (a) a project settings.local.json with a trailing comma
      ["a-shell-push", "ctx_execute", { language: "shell", code: PUSH }, true, "ask"],
      ["a-shell-rm", "ctx_execute", { language: "shell", code: RM }, true, "deny"],
      ["a-batch-push", "ctx_batch", { commands: ["ls", PUSH] }, true, "ask"],
      // (b) a command in non-shell code text
      ["b-js-push", "ctx_execute", { language: "javascript", code: `const { execSync } = require("child_process");\nexecSync("${PUSH}");` }, false, "ask"],
      ["b-py-push", "ctx_execute", { language: "python", code: `import os\nos.system('${PUSH}')` }, false, "ask"],
      ["b-py-rm", "ctx_execute", { language: "python", code: `import os\nos.system('${RM}')` }, false, "deny"],
      ["b-py-list", "ctx_execute", { language: "python", code: `import subprocess\nsubprocess.run("${RM}", shell=True)` }, false, "deny"],
      ["b-file-push", "ctx_execute", { language: "python", file: "data.log", code: `import os\nos.system('${PUSH}')` }, false, "ask"],
      // (b) interpreter code given inline to a shell command
      ["b-batch-py", "ctx_batch", { commands: ["ls", `python3 -c "import os; os.system('${PUSH}')"`] }, false, "ask"],
      ["b-shell-node", "ctx_execute", { language: "shell", code: `node -e 'require("child_process").execSync("${RM}")'` }, false, "deny"],
      // a rule word that is part of a longer word is not a command
      ["n-py-farm", "ctx_execute", { language: "python", code: "print('farm x')\nimport os\nos.rmdir('d')" }, false, "allow"],
      ["n-js-pushover", "ctx_execute", { language: "javascript", code: "const s = 'git pushover';" }, false, "allow"],
    ];
    const got = [];
    for (const [name, tool, input, badLocal] of rows) got.push(await run("1470-" + name, tool, input, badLocal));
    assert.deepEqual(rows.map((r, i) => r[0] + " " + got[i]), rows.map((r) => r[0] + " " + r[4]));
  });

  // D-SEC-READ-RULES-1 (a private report on 2.2.22; Claude Code docs "How path patterns match"): a Read
  // rule without an anchor (`path`, `./path`) is relative to the current directory and follows gitignore: a bare name
  // such as `.env` matches at any depth, and `dir/**` in a deny or ask rule matches that dir at any depth. The hook read
  // such a rule against the absolute path, so `Read(.env)` matched nothing. ctx_index(path=) had no user-rule check at all
  // (v1 #442 parity). Real hook, Claude Code payload, rules in a temp HOME, each verdict below.
  test("[D-SEC-READ-RULES-1] real hook: Read rules apply to ctx_index(path) and ctx_execute(file), relative rules as Claude Code reads them", async () => {
    const MCP = "mcp__plugin_context-mode_context-mode__";
    const run = async (name, rules, tool, tool_input) => {
      const { h, p } = fresh("sec-" + name);
      writeSettings(h, "settings.json", { permissions: rules });
      const env = { HOME: h, USERPROFILE: h, PATH: process.env.PATH, CLAUDE_PROJECT_DIR: p };
      const savedWrite = process.stderr.write;
      process.stderr.write = () => true;
      let out;
      try {
        out = await handleHook("claude-code", { hook_event_name: "PreToolUse", session_id: "s-sec", cwd: p, tool_name: MCP + tool, tool_input }, env);
      } finally {
        process.stderr.write = savedWrite;
      }
      return out.stdout === "" ? "allow" : JSON.parse(out.stdout).hookSpecificOutput?.permissionDecision;
    };
    const ENV = { deny: ["Read(.env)"] };
    const rows = [
      ["index-env", ENV, "ctx_index", { path: ".env" }, "deny"],
      ["index-env-deep", ENV, "ctx_index", { path: "cfg/.env" }, "deny"],
      ["index-env-star", { deny: ["Read(**/.env*)"] }, "ctx_index", { path: "cfg/.env.local" }, "deny"],
      ["index-bare-glob", { deny: ["Read(*.pem)"] }, "ctx_index", { path: "keys/server.pem" }, "deny"],
      ["index-dir-rule", { deny: ["Read(secrets/**)"] }, "ctx_index", { path: "lib/secrets/key.txt" }, "deny"],
      ["index-anchored", { deny: ["Read(./cfg/*)"] }, "ctx_index", { path: "cfg/app.json" }, "deny"],
      ["index-ask", { ask: ["Read(.env)"] }, "ctx_index", { path: ".env" }, "ask"],
      ["exec-file-env", ENV, "ctx_execute", { language: "python", code: "x", file: ".env" }, "deny"],
      ["exec-file-deep", ENV, "ctx_execute", { language: "python", code: "x", file: "sub/.env" }, "deny"],
      // not the denied name, or a rule with a path that anchors it elsewhere
      ["n-index-envtxt", ENV, "ctx_index", { path: "env.txt" }, "allow"],
      ["n-index-xenv", ENV, "ctx_index", { path: "x.env" }, "allow"],
      ["n-index-src", ENV, "ctx_index", { path: "src/a.ts" }, "allow"],
      ["n-index-anchored-deep", { deny: ["Read(./cfg/*)"] }, "ctx_index", { path: "lib/cfg/app.json" }, "allow"],
      ["n-index-content", ENV, "ctx_index", { content: "x", source: ".env" }, "allow"],
    ];
    const got = [];
    for (const [name, rules, tool, input] of rows) got.push(await run(name, rules, tool, input));
    assert.deepEqual(rows.map((r, i) => r[0] + " " + got[i]), rows.map((r) => r[0] + " " + r[4]));
  });

  // D-SEC-INDEX-WALK-1: a folder given to ctx_index is walked by the tool, after the hook; each file a Read deny or ask
  // rule covers is skipped (never read, never stored), and a single file a deny rule covers is refused by the tool too,
  // for a host that runs no hook.
  test("[D-SEC-INDEX-WALK-1] ctx_index skips the files under the user's Read deny and ask rules; ctx_search never finds them", async () => {
    const { h, p } = fresh("sec-walk");
    writeSettings(h, "settings.json", { permissions: { deny: ["Read(.env)", "Read(secrets/**)"], ask: ["Read(*.pem)"] } });
    const put = (rel, text) => { mkdirSync(join(p, rel, ".."), { recursive: true }); writeFileSync(join(p, rel), text); };
    put(".env", "TOKEN=SECWALKENV1\n");
    put("cfg/.env", "TOKEN=SECWALKENV2\n");
    put("lib/secrets/key.txt", "SECWALKKEY3\n");
    put("keys/server.pem", "SECWALKPEM4\n");
    put("src/a.ts", "export const SECWALKOPEN5 = 1;\n");
    const projectDir = join(p, ".cm", "projects", "e".repeat(16));
    const ctx = {
      project: { projectKey: "e".repeat(16), projectDir, dbPath: join(projectDir, "context.db"), worktree: p, containmentRoot: p, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" },
      agent: "claude-code", sessionId: "s-walk", turn: 1, signal: new AbortController().signal, protocolVersion: "2025-06-18",
    };
    const r = await ctxIndex.handler({ path: "." }, ctx);
    assert.notEqual(r.isError, true, r.text);
    assert.ok(r.text.includes("4 files"), `the reply names the skipped files: ${r.text}`);
    const text = async (q) => (await ctxSearch.handler({ queries: [q] }, ctx)).text;
    for (const q of ["SECWALKENV1", "SECWALKENV2", "SECWALKKEY3", "SECWALKPEM4"]) assert.ok(!(await text(q)).includes(q), q + " was stored");
    assert.ok((await text("SECWALKOPEN5")).includes("SECWALKOPEN5"), "a file no rule covers is indexed");
    const one = await ctxIndex.handler({ path: ".env" }, ctx);
    assert.equal(one.isError, true, one.text);
    assert.ok(one.text.startsWith(USER_DENY_REASON_PREFIX + "Read(.env)"), one.text);
  });

  // D-SEC-ARGV-1 (same report): a Bash rule with a space (`Bash(sudo *)`, `Bash(rm -rf /*)`) missed a command written as a
  // quoted argv list in non-shell code (`subprocess.run(["sudo", "id"])`), where a quote and a comma, not a space, part
  // the words. The list is read as the words it holds, so the same rules match; `Bash(sudo:*)` already did.
  test("[D-SEC-ARGV-1] a Bash rule with a space matches a command written as a quoted argv list in code", () => {
    const CODEX = getAdapter("codex");
    const ev = (language, code) => ({ event: "PreToolUse", agent: "codex", sessionId: "s", cwd: process.cwd(), tool: { name: "ctx_execute", canonicalName: "ctx_execute", input: { language, code } } });
    const kind = (language, code, rules) => decide(ev(language, code), CODEX, rules).kind;
    const SUDO = ["Bash(sudo *)"];
    const RM = ["Bash(rm -rf /*)"];
    const rows = [
      ["py-run", "python", 'import subprocess\nsubprocess.run(["sudo", "id"])', SUDO, "deny"],
      ["py-run-single", "python", "import subprocess\nsubprocess.run(['sudo','id'])", SUDO, "deny"],
      ["py-rm", "python", 'import subprocess\nsubprocess.run(["rm", "-rf", "/"])', RM, "deny"],
      ["py-execvp", "python", 'import os\nos.execvp("sudo", ["sudo", "-u", "root", "id"])', SUDO, "deny"],
      ["js-spawn", "javascript", 'require("child_process").spawnSync("sudo", ["id"])', SUDO, "deny"],
      ["js-execfile", "javascript", 'require("child_process").execFileSync("rm", ["-rf", "/"])', RM, "deny"],
      ["py-multiline", "python", 'import subprocess\nsubprocess.run([\n    "sudo",\n    "id",\n])', SUDO, "deny"],
      ["py-colon", "python", 'import subprocess\nsubprocess.run(["sudo", "id"])', ["Bash(sudo:*)"], "deny"],
      ["n-sudoers", "python", 'import subprocess\nsubprocess.run(["sudoers", "x"])', SUDO, "allow"],
      ["n-pseudo", "python", 'import subprocess\nsubprocess.run(["pseudo", "id"])', SUDO, "allow"],
      ["n-rm-safe", "python", 'import subprocess\nsubprocess.run(["rm", "-rf", "build"])', RM, "allow"],
      ["n-ls", "python", 'import subprocess\nsubprocess.run(["ls", "-la"])', SUDO, "allow"],
    ];
    assert.deepEqual(rows.map((r) => r[0] + " " + kind(r[1], r[2], r[3])), rows.map((r) => r[0] + " " + r[4]));
  });

  // D-SEC-WRAP-1: a deny rule naming a wrapper (`Bash(sudo *)`) missed `time sudo id`, `FOO=1 sudo id` or `timeout 5
  // sudo id`, since only the innermost command (`id`) and the written text were matched; and `nohup`, `stdbuf`,
  // `builtin`, `noglob` were not unwrapped, so `nohup rm -rf x` passed `Bash(rm *)`. Every wrapper level is now matched,
  // and those four are unwrapped too (the wrappers the Claude Code permission docs strip).
  test("[D-SEC-WRAP-1] a Bash rule matches the command at every wrapper level, nohup stdbuf builtin noglob unwrapped", () => {
    const CC = getAdapter("claude-code");
    const ev = (name, input) => ({ event: "PreToolUse", agent: "claude-code", sessionId: "s", cwd: process.cwd(), tool: { name, canonicalName: name, input } });
    const kinds = (cmd, rules) => [
      decide(ev("Bash", { command: cmd }), CC, rules).kind,
      decide(ev("ctx_execute", { language: "shell", code: cmd }), CC, rules).kind,
      decide(ev("ctx_batch", { commands: ["ls", cmd] }), CC, rules).kind,
    ].join("/");
    const SUDO = ["Bash(sudo *)"];
    const RM = ["Bash(rm *)"];
    const D = "deny/deny/deny";
    const A = "allow/allow/allow";
    const rows = [
      ["sudo id", SUDO, D],
      ["time sudo id", SUDO, D],
      ["FOO=1 sudo id", SUDO, D],
      ["timeout 5 sudo id", SUDO, D],
      ["nohup sudo id", SUDO, D],
      ["nice -n 5 sudo -u root id", SUDO, D],
      ["time sudo id", ["Bash(sudo:*)"], D],
      ["bash -c 'time sudo id'", SUDO, D],
      ["nohup rm -rf /tmp/x", RM, D],
      ["stdbuf -o0 rm -rf /tmp/x", RM, D],
      ["stdbuf -o L rm -rf /tmp/x", RM, D],
      ["builtin rm -rf /tmp/x", RM, D],
      ["noglob rm -rf /tmp/x", RM, D],
      ["time rm -rf /tmp/x", RM, D],
      ["cat /etc/sudoers", SUDO, A],
      ["time id", SUDO, A],
      ["nohup ls -la", RM, A],
      ["stdbuf -o0 echo rm", RM, A],
      ["echo sudo id", SUDO, A],
    ];
    assert.deepEqual(rows.map((r) => r[0] + " " + kinds(r[0], r[1])), rows.map((r) => r[0] + " " + r[2]));
  });

  // ---- Read rules: links, case, anchors, bare names, classes (D-SEC-READ-MATCH-1) ----

  // S0: a Read rule matched the path as written only, so a link to a denied file (relative, absolute, a chain, or a
  // link to a denied folder) read the file under another name. A rule now matches the path as written, each link hop
  // and the path the link resolves to. A dangling link resolves to nothing and only its own name is matched.
  test("[D-SEC-READ-MATCH-1] S0: a Read rule covers a file reached through a link (relative, absolute, chain, folder link)", { skip: process.platform === "win32" ? "symlinks need a privilege on Windows" : false }, () => {
    const { p } = fresh("s0-links");
    mkdirSync(join(p, "secret"), { recursive: true });
    writeFileSync(join(p, "secret", "key.txt"), "S0KEY\n");
    writeFileSync(join(p, "open.txt"), "open\n");
    symlinkSync(join("secret", "key.txt"), join(p, "rel"));
    symlinkSync(join(p, "secret", "key.txt"), join(p, "abs"));
    symlinkSync("chain2", join(p, "chain1"));
    symlinkSync(join("secret", "key.txt"), join(p, "chain2"));
    symlinkSync("secret", join(p, "aliasdir"));
    symlinkSync(join(p, "missing"), join(p, "dangling"));
    const CC = getAdapter("claude-code");
    const ev = (name, input) => ({ event: "PreToolUse", agent: "claude-code", sessionId: "s", cwd: p, tool: { name, canonicalName: name, input } });
    const kinds = (path, rules) => [
      decide(ev("Read", { file_path: path }), CC, rules, p).kind,
      decide(ev("ctx_index", { path }), CC, rules, p).kind,
      decide(ev("ctx_execute", { language: "python", code: "print(1)", file: path }), CC, rules, p).kind,
    ].join("/");
    const D = "deny/deny/deny";
    const A = "allow/allow/allow";
    const rows = [
      ["secret/key.txt", ["Read(./secret/**)"], D],
      ["rel", ["Read(./secret/**)"], D],
      ["abs", ["Read(./secret/**)"], D],
      ["chain1", ["Read(./secret/**)"], D],
      ["aliasdir/key.txt", ["Read(./secret/**)"], D],
      ["aliasdir/key.txt", ["Read(secret/**)"], D],
      [join(p, "rel"), ["Read(" + "/" + join(p, "secret").replace(/^\//, "/") + "/**)"], D],
      ["rel", ["Read(**/key.txt)"], D],
      ["open.txt", ["Read(./secret/**)"], A],
      ["dangling", ["Read(./secret/**)"], A],
    ];
    assert.deepEqual(rows.map((r) => r[0] + " " + kinds(r[0], r[1])), rows.map((r) => r[0] + " " + r[2]));
  });

  // H3: Claude Code reads `Read(/path)` from the settings root (the project dir, or the user's config dir for a user
  // rule) and `Read(//path)` from the filesystem root. A single-slash rule matched only the filesystem root, so
  // `Read(/secrets/**)` never covered <project>/secrets. It now matches under the project dir and the user's config dir
  // too (and still the filesystem path, the reading it had before).
  test("[D-SEC-READ-MATCH-1] H3: Read(/path) is relative to the settings root; Read(//path) is the filesystem path only", () => {
    const cfg = join(root, "h3-cfg");
    const r = { tool: "Read", projectDir: proj, userDir: cfg };
    assert.equal(matchesAnyDenyPattern(join(proj, "secrets", "a.txt"), ["Read(/secrets/**)"], r), "Read(/secrets/**)");
    assert.equal(matchesAnyDenyPattern(join(cfg, "notes", "a.md"), ["Read(/notes/**)"], r), "Read(/notes/**)");
    assert.equal(matchesAnyDenyPattern("/secrets/a.txt", ["Read(/secrets/**)"], r), "Read(/secrets/**)", "the filesystem path keeps matching");
    assert.equal(matchesAnyDenyPattern(join(proj, "secrets", "a.txt"), ["Read(//secrets/**)"], r), null, "// is the filesystem root only");
    assert.equal(matchesAnyDenyPattern("/secrets/a.txt", ["Read(//secrets/**)"], r), "Read(//secrets/**)");
    assert.equal(matchesAnyDenyPattern(join(proj, "src", "a.ts"), ["Read(/secrets/**)"], r), null);
  });

  test("[D-SEC-READ-MATCH-1] H3: real hook: a project Read(/path) rule denies ctx_index and ctx_execute(file) of that project file", async () => {
    const MCP = "mcp__plugin_context-mode_context-mode__";
    const { h, p } = fresh("h3-hook");
    // Not "private": a /path rule also keeps its filesystem meaning, and macOS keeps the temp dir under /private.
    writeSettings(p, "settings.json", { permissions: { deny: ["Read(/vault/**)"] } });
    mkdirSync(join(p, "vault"), { recursive: true });
    writeFileSync(join(p, "vault", "k.txt"), "x");
    const env = { HOME: h, USERPROFILE: h, PATH: process.env.PATH, CLAUDE_PROJECT_DIR: p };
    const call = async (tool, tool_input) => {
      const out = await handleHook("claude-code", { hook_event_name: "PreToolUse", session_id: "s-h3", cwd: p, tool_name: MCP + tool, tool_input }, env);
      return out.stdout === "" ? "allow" : JSON.parse(out.stdout).hookSpecificOutput?.permissionDecision;
    };
    assert.equal(await call("ctx_index", { path: "vault/k.txt" }), "deny");
    assert.equal(await call("ctx_execute", { language: "python", code: "print(1)", file: "vault/k.txt" }), "deny");
    assert.equal(await call("ctx_index", { path: "README.md" }), "allow");
  });

  // M6: macOS and Windows file systems ignore letter case, so `Read(./Secret/**)` covers `secret/x` there; Windows
  // also writes a drive as `//c/Users/...` in a rule and its letter in either case.
  test("[D-SEC-READ-MATCH-1] M6: Read rules ignore letter case on darwin and win32; //c/... and the drive letter case on Windows", () => {
    const rule = ["Read(//Users/Me/Secret/**)"];
    assert.equal(matchesAnyDenyPattern("/users/me/secret/a", rule, { tool: "Read", platform: "darwin" }), rule[0]);
    assert.equal(matchesAnyDenyPattern("/users/me/secret/a", rule, { tool: "Read", platform: "linux" }), null, "linux keeps case");
    assert.equal(matchesAnyDenyPattern("/USERS/ME/SECRET/a", rule, { tool: "Read", platform: "win32" }), rule[0]);
    const win = { tool: "Read", platform: "win32" };
    assert.equal(matchesAnyDenyPattern("C:/Users/me/.ssh/id_rsa", ["Read(//c/Users/me/.ssh/**)"], win), "Read(//c/Users/me/.ssh/**)");
    assert.equal(matchesAnyDenyPattern("c:/Users/me/.ssh/id_rsa", ["Read(//C/Users/me/.ssh/**)"], win), "Read(//C/Users/me/.ssh/**)");
    assert.equal(matchesAnyDenyPattern("C:/Users/me/.ssh/id_rsa", ["Read(C:/Users/me/.ssh/**)"], win), "Read(C:/Users/me/.ssh/**)");
    assert.equal(matchesAnyDenyPattern("D:/Users/me/.ssh/id_rsa", ["Read(//c/Users/me/.ssh/**)"], win), null, "another drive");
    const proj2 = "C:/work/app";
    assert.equal(matchesAnyDenyPattern("c:/work/app/.ENV", ["Read(.env)"], { tool: "Read", platform: "win32", projectDir: proj2 }), "Read(.env)");
  });

  // L1: a bare tool name (`Bash`, `Read`, `WebFetch`, `PowerShell`) in Claude Code matches every call of that tool.
  test("[D-SEC-READ-MATCH-1] L1: a bare tool rule matches every call of the tool", () => {
    assert.equal(matchesAnyDenyPattern("ls -la", ["Read", "Bash"], { tool: "Bash" }), "Bash");
    assert.equal(matchesAnyDenyPattern("/etc/hosts", ["Bash", "Read"], { tool: "Read", projectDir: proj }), "Read");
    assert.equal(matchesAnyDenyPattern("ls", ["Bash()"], { tool: "Bash" }), null, "an empty glob stays no rule");
    const CC = getAdapter("claude-code");
    const ev = (name, input) => ({ event: "PreToolUse", agent: "claude-code", sessionId: "s", cwd: proj, tool: { name, canonicalName: name, input } });
    assert.equal(decide(ev("ctx_execute", { language: "shell", code: "ls" }), CC, ["Bash"], proj).kind, "deny");
    assert.equal(decide(ev("ctx_batch", { commands: ["ls"] }), CC, ["Bash"], proj).kind, "deny");
    assert.equal(decide(ev("ctx_index", { path: "a.md" }), CC, ["Read"], proj).kind, "deny");
    assert.equal(decide(ev("ctx_index", { path: "a.md" }), CC, [], proj, ["Read"]).kind, "ask");
    assert.equal(decide(ev("ctx_index", { content: "x" }), CC, ["Read"], proj).kind, "allow", "inline content reads no file");
  });

  // L3: gitignore character classes in a Read rule: `[0-9]`, `[abc]`, `[!x]` / `[^x]`, never a "/".
  test("[D-SEC-READ-MATCH-1] L3: Read rules read gitignore [...] character classes", () => {
    const r = { tool: "Read", projectDir: proj };
    const m = (path, glob) => matchesAnyDenyPattern(path, ["Read(" + glob + ")"], r) !== null;
    assert.ok(m("/a/key1.pem", "**/key[0-9].pem"));
    assert.ok(!m("/a/key10.pem", "**/key[0-9].pem"));
    assert.ok(!m("/a/keyx.pem", "**/key[0-9].pem"));
    assert.ok(m("/a/keyx.pem", "**/key[!0-9].pem"));
    assert.ok(m("/a/keyx.pem", "**/key[^0-9].pem"));
    assert.ok(!m("/a/key1.pem", "**/key[!0-9].pem"));
    assert.ok(m("/a/b.env", "**/[ab].env"));
    assert.ok(!m("/a/c.env", "**/[ab].env"));
    assert.ok(m("/a/]x", "**/[]]x"), "a ] first in the class is a literal");
    assert.ok(m("/a/k[.pem", "**/k[.pem"), "an unclosed [ is a literal");
    assert.ok(!m("/a/k/x", "**/k[/]x"), "a class never matches /");
    assert.ok(m(join(proj, "cfg", "Secret1.json"), "cfg/Secret[0-9].json"));
  });


  // ---- which settings files hold the rules (D-SEC-RULE-FILES-1) ----

  // H1: Claude Code reads managed settings (managed-settings.json, then managed-settings.d/*.json in name order) from an
  // OS dir before every other file, and an organization's rules there cannot be dropped. They were never read. A managed
  // file that is present but cannot be read or parsed now fails closed: every PreToolUse is denied, flag or not.
  test("[D-SEC-RULE-FILES-1] H1: managed settings are read first; a bad managed file fails closed", async () => {
    const { h, p } = fresh("h1-managed");
    const m = join(root, "h1-managed", "managed");
    mkdirSync(join(m, "managed-settings.d"), { recursive: true });
    writeFileSync(join(m, "managed-settings.json"), JSON.stringify({ permissions: { deny: ["Bash(sudo:*)"], ask: ["Bash(git push:*)"] } }));
    writeFileSync(join(m, "managed-settings.d", "20-b.json"), JSON.stringify({ permissions: { deny: ["Read(./b/**)"] } }));
    writeFileSync(join(m, "managed-settings.d", "10-a.json"), JSON.stringify({ permissions: { deny: ["Read(./a/**)"] } }));
    writeFileSync(join(m, "managed-settings.d", "notes.txt"), "not json");
    writeSettings(p, "settings.json", { permissions: { deny: ["Bash(rm:*)"] } });
    const env = { HOME: h, USERPROFILE: h, PATH: process.env.PATH, CLAUDE_PROJECT_DIR: p, CM_MANAGED_SETTINGS_DIR: m };
    assert.deepEqual(readUserRules(p, "claude-code", env), { deny: ["Bash(sudo:*)", "Read(./a/**)", "Read(./b/**)", "Bash(rm:*)"], ask: ["Bash(git push:*)"] });
    const managedSettingsDir = (pl) => userDenyModule.managedSettingsDir?.(pl);
    assert.equal(managedSettingsDir("darwin"), "/Library/Application Support/ClaudeCode");
    assert.equal(managedSettingsDir("linux"), "/etc/claude-code");
    assert.equal(managedSettingsDir("win32"), "C:\\Program Files\\ClaudeCode");
    const MCP = "mcp__plugin_context-mode_context-mode__";
    const call = async (tool_name, tool_input) => {
      const out = await handleHook("claude-code", { hook_event_name: "PreToolUse", session_id: "s-h1", cwd: p, tool_name, tool_input }, env);
      return out.stdout === "" ? { decision: "allow" } : { decision: JSON.parse(out.stdout).hookSpecificOutput?.permissionDecision, reason: JSON.parse(out.stdout).hookSpecificOutput?.permissionDecisionReason };
    };
    assert.equal((await call(MCP + "ctx_execute", { language: "shell", code: "sudo id" })).decision, "deny", "a managed deny rule applies");
    assert.equal((await call(MCP + "ctx_execute", { language: "shell", code: "git push origin x" })).decision, "ask", "a managed ask rule applies");
    writeFileSync(join(m, "managed-settings.d", "30-bad.json"), "{,}");
    assert.equal(readUserRules(p, "claude-code", env)?.closed, true, "a bad managed file closes the policy");
    for (const [tool, input] of [[MCP + "ctx_execute", { language: "shell", code: "ls" }], ["Bash", { command: "ls" }], ["Read", { file_path: join(p, "x") }]]) {
      const got = await call(tool, input);
      assert.deepEqual(got, { decision: "deny", reason: prefixToolNames(POLICY_UNREADABLE_LINE, "mcp__plugin_context-mode_context-mode__") }, tool);
    }
  });

  // H2: Claude Code reads project settings from the folder the session started in (CLAUDE_PROJECT_DIR). The hook and
  // ctx_index read them from the git root only, so in a monorepo package the package's own rules were never read. Both
  // are read now: the started folder's first, then the git root's (no rule that applied before is dropped).
  test("[D-SEC-RULE-FILES-1] H2: the started folder's project rules apply in the hook and ctx_index, with the git root's", async () => {
    const { h, p } = fresh("h2-subdir");
    execFileSync("git", ["init", "-q", p]);
    const pkg = join(p, "packages", "app");
    mkdirSync(pkg, { recursive: true });
    writeSettings(pkg, "settings.json", { permissions: { deny: ["Bash(sudo:*)", "Read(.env)"] } });
    writeSettings(p, "settings.json", { permissions: { deny: ["Bash(rm:*)"] } });
    writeFileSync(join(pkg, ".env"), "H2SECRET=1\n");
    const env = { HOME: h, USERPROFILE: h, PATH: process.env.PATH, CLAUDE_PROJECT_DIR: pkg };
    const MCP = "mcp__plugin_context-mode_context-mode__";
    const call = async (tool, tool_input) => {
      const out = await handleHook("claude-code", { hook_event_name: "PreToolUse", session_id: "s-h2", cwd: pkg, tool_name: MCP + tool, tool_input }, env);
      return out.stdout === "" ? "allow" : JSON.parse(out.stdout).hookSpecificOutput?.permissionDecision;
    };
    assert.equal(await call("ctx_execute", { language: "shell", code: "sudo id" }), "deny", "the started folder's rule");
    assert.equal(await call("ctx_execute", { language: "shell", code: "rm -rf x" }), "deny", "the git root's rule");
    assert.equal(await call("ctx_execute", { language: "shell", code: "ls" }), "allow");
    const saved = process.env.CLAUDE_PROJECT_DIR;
    process.env.CLAUDE_PROJECT_DIR = pkg;
    try {
      const project = resolveProject("claude-code", { env, argv: [], cwd: pkg });
      assert.equal(project.worktree, realpathSync.native(p));
      assert.equal(project.startDir, realpathSync.native(pkg));
      const ctx = { project, agent: "claude-code", sessionId: "s-h2", turn: 1, signal: new AbortController().signal, protocolVersion: "2025-06-18" };
      const r = await ctxIndex.handler({ path: "packages/app/.env" }, ctx);
      assert.equal(r.isError, true, r.text);
      assert.ok(r.text.startsWith(USER_DENY_REASON_PREFIX + "Read(.env)"), r.text);
    } finally {
      if (saved === undefined) delete process.env.CLAUDE_PROJECT_DIR; else process.env.CLAUDE_PROJECT_DIR = saved;
    }
  });

  // L2: CONTEXT_MODE_REQUIRE_SECURITY=1 asks for fail-closed rules. One bad settings file next to a good one was skipped
  // (#1470), so its rules were silently lost under the flag too. Under the flag any present file that cannot be read or
  // parsed now fails closed; without the flag it is skipped as before.
  test("[D-SEC-RULE-FILES-1] L2: under CONTEXT_MODE_REQUIRE_SECURITY=1 one bad settings file fails closed", () => {
    const { h, p } = fresh("l2-strict");
    writeSettings(p, "settings.local.json", "{,}");
    writeSettings(h, "settings.json", { permissions: { deny: ["Bash(rm:*)"] } });
    const env = { HOME: h, USERPROFILE: h };
    assert.deepEqual(readUserRules(p, "claude-code", env), { deny: ["Bash(rm:*)"], ask: [] }, "no flag: the bad file is skipped (#1470)");
    assert.equal(readUserRules(p, "claude-code", { ...env, CONTEXT_MODE_REQUIRE_SECURITY: "1" }), null, "flag: fail closed");
  });


  // ---- Bash rules on shell text (D-SEC-SHELL-1) ----

  // M2: a Bash rule missed a command the shell runs from text it gets another way than as its first word: `exec`, `eval`,
  // a script fed to a shell on stdin (a pipe, a heredoc, a here-string), ANSI-C quoting (`$'\x72m'`), a command in a
  // variable set in the same text, `find -exec`, and the commands git runs from `-c alias.x=!cmd` and command-valued
  // keys. Each is now read as the command it runs, in the hook's Bash, ctx_execute(shell) and ctx_batch checks alike.
  // A rule word that is only data (`echo 'rm -rf x'`, a commit message) stays allowed.
  test("[D-SEC-SHELL-1] M2: Bash rules match commands run by exec, eval, a shell fed on stdin, $'...', variables, find -exec and git -c", () => {
    const CC = getAdapter("claude-code");
    const ev = (name, input) => ({ event: "PreToolUse", agent: "claude-code", sessionId: "s", cwd: process.cwd(), tool: { name, canonicalName: name, input } });
    const kinds = (cmd, rules) => [
      decide(ev("Bash", { command: cmd }), CC, rules).kind,
      decide(ev("ctx_execute", { language: "shell", code: cmd }), CC, rules).kind,
      decide(ev("ctx_batch", { commands: ["ls", cmd] }), CC, rules).kind,
    ].join("/");
    const RM = ["Bash(rm -rf *)"];
    const SUDO = ["Bash(sudo:*)"];
    const D = "deny/deny/deny";
    const A = "allow/allow/allow";
    const rows = [
      ["exec rm -rf /tmp/x", RM, D],
      ["exec -a name rm -rf /tmp/x", RM, D],
      ["eval 'rm -rf /tmp/x'", RM, D],
      ["eval rm -rf /tmp/x", RM, D],
      ["echo 'rm -rf /tmp/x' | sh", RM, D],
      ["printf 'rm -rf /tmp/x' | bash -s", RM, D],
      ["sh <<EOF\nrm -rf /tmp/x\nEOF", RM, D],
      ["bash <<< 'rm -rf /tmp/x'", RM, D],
      ["$'\\x72m' -rf /tmp/x", RM, D],
      ["$'\\162m' -rf /tmp/x", RM, D],
      ["X=rm; $X -rf /tmp/x", RM, D],
      ["X=rm\n\"${X}\" -rf /tmp/x", RM, D],
      ["${CMD:-rm} -rf /tmp/x", RM, D],
      ["find . -exec rm -rf {} \\;", RM, D],
      ["find . -execdir sudo id \\;", SUDO, D],
      ["git -c alias.x='!rm -rf /tmp/x' x", RM, D],
      ["git -c core.sshCommand='sudo id' fetch", SUDO, D],
      ["git commit -m 'drop the rm -rf step'", RM, A],
      ["echo 'rm -rf /tmp/x'", RM, A],
      ["echo hi | sh", RM, A],
      ["find . -name '*.log' -print", RM, A],
      ["git -c core.quotepath=off status", SUDO, A],
      ["eval echo hi", RM, A],
      ["X=ls; $X -la", RM, A],
      ["$'ls' -la", RM, A],
    ];
    assert.deepEqual(rows.map((r) => JSON.stringify(r[0]) + " " + kinds(r[0], r[1])), rows.map((r) => JSON.stringify(r[0]) + " " + r[2]));
    // macOS and Windows find a command by any letter case, so the command name of a Bash rule folds there.
    const folds = process.platform === "darwin" || process.platform === "win32";
    assert.equal(kinds("RM -rf /tmp/x", RM), folds ? D : A, "RM on " + process.platform);
    assert.equal(kinds("SUDO id", SUDO), folds ? D : A, "SUDO on " + process.platform);
  });

  // L6: Claude Code's PowerShell(...) rules never reached ctx_execute(language:"powershell"); only the Bash rules were read
  // on its code. They apply now, by any letter case (PowerShell ignores case), deny and ask alike.
  test("[D-SEC-SHELL-1] L6: PowerShell(...) rules apply to ctx_execute(language:\"powershell\")", () => {
    const CC = getAdapter("claude-code");
    const ev = (language, code) => ({ event: "PreToolUse", agent: "claude-code", sessionId: "s", cwd: process.cwd(), tool: { name: "ctx_execute", canonicalName: "ctx_execute", input: { language, code } } });
    const kind = (language, code, deny, ask = []) => decide(ev(language, code), CC, deny, process.cwd(), ask).kind;
    const RI = ["PowerShell(Remove-Item:*)"];
    assert.equal(kind("powershell", "Remove-Item -Recurse -Force C:\\x", RI), "deny");
    assert.equal(kind("powershell", "Get-ChildItem\nremove-item C:\\x", RI), "deny", "any letter case, any line");
    assert.equal(kind("powershell", "Get-ChildItem C:\\x", RI), "allow");
    assert.equal(kind("powershell", "Invoke-WebRequest https://example.com", [], ["PowerShell(Invoke-WebRequest:*)"]), "ask");
    assert.equal(kind("powershell", "Get-Date", ["PowerShell"]), "deny", "a bare PowerShell rule");
    assert.equal(kind("python", "print('Remove-Item x')", RI), "allow", "PowerShell rules read PowerShell code only");
  });

  // M5: a subagent's large shell command goes to run.mjs as base64. The hook saw only `node run.mjs <b64>`, so a Bash
  // run.mjs call the model wrote itself skipped every Bash rule. The hook now reads the command it carries, deny and ask.
  test("[D-SEC-SHELL-1] M5: the hook reads the command a run.mjs call carries, deny and ask rules alike", () => {
    const CC = getAdapter("claude-code");
    const b64 = (s) => Buffer.from(s, "utf8").toString("base64url");
    const wrap = (cmd) => `node "/opt/cm/run.mjs" ${b64(cmd)} ${b64("[]")} ${b64("why")}`;
    const ev = (command) => ({ event: "PreToolUse", agent: "claude-code", sessionId: "s", cwd: process.cwd(), tool: { name: "Bash", canonicalName: "Bash", input: { command } } });
    const RM = ["Bash(rm -rf *)"];
    assert.equal(decide(ev(wrap("rm -rf /tmp/x")), CC, RM).kind, "deny");
    assert.equal(decide(ev(wrap("ls && rm -rf /tmp/x")), CC, RM).kind, "deny");
    assert.equal(decide(ev(wrap("rm -rf /tmp/x")), CC, [], process.cwd(), RM).kind, "ask");
    assert.equal(decide(ev(wrap("ls -la")), CC, RM, process.cwd(), RM).kind, "allow");
    assert.equal(decide(ev("node run.mjs notbase64!"), CC, RM, process.cwd(), RM).kind, "allow");
  });


  // D-SEC-WEBFETCH-1 (H4): the hook checked no WebFetch rule on ctx_index(url): `WebFetch(domain:x)` let the page in.
  test("[D-SEC-WEBFETCH-1] H4: the hook applies WebFetch deny and ask rules (domain:, a URL glob, the bare name) to ctx_index(url)", () => {
    const ix = (url) => ({ event: "PreToolUse", agent: "claude-code", sessionId: "s", cwd: process.cwd(), tool: { name: "ctx_index", canonicalName: "ctx_index", input: { url } } });
    const deny = ["WebFetch(domain:example.com)", "WebFetch(https://docs.test/private/*)"];
    const CC = getAdapter("claude-code");
    const hit = (url, rules = deny, ask = []) => decide(ix(url), CC, rules, process.cwd(), ask);
    assert.equal(hit("https://example.com/a").reason, USER_DENY_REASON_PREFIX + "WebFetch(domain:example.com)");
    assert.equal(hit("https://API.Example.com:8443/a").kind, "deny", "a subdomain, any letter case and port");
    assert.equal(hit("https://notexample.com/a").kind, "allow");
    assert.equal(hit("https://example.com.evil.test/a").kind, "allow");
    assert.equal(hit("https://docs.test/private/key").reason, USER_DENY_REASON_PREFIX + "WebFetch(https://docs.test/private/*)");
    assert.equal(hit("https://docs.test/public").kind, "allow");
    assert.equal(hit("https://any.test/", ["WebFetch"]).kind, "deny", "the bare name is every fetch");
    const asked = hit("https://ask.test/x", [], ["WebFetch(domain:ask.test)"]);
    assert.equal(asked.kind, "ask");
    assert.ok(asked.reason.includes("WebFetch(domain:ask.test)"), asked.reason);
    assert.equal(hit("https://ok.test/", ["Bash(curl:*)"]).kind, "allow", "a Bash rule is not a WebFetch rule");
  });

  // ---- the tools apply the rules too (D-SEC-TOOL-RULES-1) ----

  function toolCtx(p, extra = {}) {
    const projectDir = join(p, ".cm", "projects", "f".repeat(16));
    return {
      project: { projectKey: "f".repeat(16), projectDir, dbPath: join(projectDir, "context.db"), worktree: p, containmentRoot: p, agent: "claude-code", source: "env:CLAUDE_PROJECT_DIR" },
      agent: "claude-code", sessionId: "s-tools", turn: 1, signal: new AbortController().signal, protocolVersion: "2025-06-18", ...extra,
    };
  }

  // S0 (tools) + L4: a folder walk kept the link's own path for a file under a linked folder (`aliasdir/key.txt` ->
  // secret/key.txt), so a Read rule on secret/** never saw it, and ctx_execute(file) checked no Read rule at all. The walk
  // now names the real path of each file and the tool checks both names; the file it reads is the one it checked.
  test("[D-SEC-TOOL-RULES-1] S0: ctx_index skips a denied file reached through a linked folder; ctx_execute(file) applies the Read rules", { skip: process.platform === "win32" ? "symlinks need a privilege on Windows" : false }, async () => {
    const { h, p } = fresh("tools-s0");
    writeSettings(h, "settings.json", { permissions: { deny: ["Read(./secret/**)"] } });
    mkdirSync(join(p, "secret"), { recursive: true });
    writeFileSync(join(p, "secret", "key.txt"), "TOOLSZEROKEY\n");
    writeFileSync(join(p, "open.txt"), "TOOLSZEROOPEN\n");
    symlinkSync("secret", join(p, "aliasdir"));
    symlinkSync(join("secret", "key.txt"), join(p, "keylink"));
    const ctx = toolCtx(p);
    const r = await ctxIndex.handler({ path: "." }, ctx);
    assert.notEqual(r.isError, true, r.text);
    // secret/key.txt, keylink and aliasdir/key.txt (a folder reached twice is walked once, by either name) are skipped.
    assert.ok(r.text.startsWith("Indexed 1 source(s)") && r.text.includes("that your Read deny or ask rules cover"), r.text);
    const text = async (q) => (await ctxSearch.handler({ queries: [q] }, ctx)).text;
    assert.ok(!(await text("TOOLSZEROKEY")).includes("TOOLSZEROKEY"), "the denied file was stored");
    assert.ok((await text("TOOLSZEROOPEN")).includes("TOOLSZEROOPEN"));
    for (const path of ["aliasdir/key.txt", "keylink"]) {
      const one = await ctxIndex.handler({ path }, ctx);
      assert.equal(one.isError, true, path + ": " + one.text);
      assert.ok(one.text.startsWith(USER_DENY_REASON_PREFIX), one.text);
    }
    const { ctxExecute } = await import("../src/core/tools/execute.ts");
    const ex = await ctxExecute.handler({ language: "shell", code: 'cat "$CTX_FILE"', file: "aliasdir/key.txt" }, ctx);
    assert.equal(ex.isError, true, ex.text);
    assert.ok(ex.text.startsWith(USER_DENY_REASON_PREFIX + "Read(./secret/**)"), ex.text);
    assert.ok(!ex.text.includes("TOOLSZEROKEY"));
  });

  // L4: the walk checked a file, then read it later by name; a swap of that name for a link between the two read the
  // link's target. The read now opens the checked real path without following a link and checks it is the same file.
  test("[D-SEC-TOOL-RULES-1] L4: a file swapped for a link after the walk checked it is not read", { skip: process.platform === "win32" ? "symlinks need a privilege on Windows" : false }, async () => {
    const { p } = fresh("tools-l4");
    mkdirSync(join(p, "secret"), { recursive: true });
    writeFileSync(join(p, "secret", "key.txt"), "TOCTOUKEY\n");
    writeFileSync(join(p, "a.txt"), "plain\n");
    const { walkDir, readWalked } = await import("../src/core/index/walk.ts");
    const files = walkDir(p, p);
    const a = files.find((f) => f.relPath === "a.txt");
    assert.equal(readWalked(a)?.toString("utf8"), "plain\n");
    rmSync(join(p, "a.txt"));
    symlinkSync(join(p, "secret", "key.txt"), join(p, "a.txt"));
    assert.equal(readWalked(a), undefined, "the swapped name is not read");
  });

  // M1: the tools checked no Bash rule and no ask rule: a host that runs no hook, or a hook that failed (its fallback lets
  // the own ctx_* tools through), ran a denied command. ctx_execute, ctx_batch and ctx_index now apply the deny rules
  // themselves, and an ask rule unless the hook asked the user about this very call (a grant by the host's call id).
  test("[D-SEC-TOOL-RULES-1] M1: ctx_execute and ctx_batch refuse a denied command; an ask rule needs the hook's prompt for this call", async () => {
    const { h, p } = fresh("tools-m1");
    writeSettings(h, "settings.json", { permissions: { deny: ["Bash(touch:*)"], ask: ["Bash(mkdir:*)"] } });
    const { ctxExecute } = await import("../src/core/tools/execute.ts");
    const { ctxBatch } = await import("../src/core/tools/batch.ts");
    const ctx = toolCtx(p);
    const ex = await ctxExecute.handler({ language: "shell", code: "touch m1" }, ctx);
    assert.equal(ex.isError, true, ex.text);
    assert.ok(ex.text.startsWith(USER_DENY_REASON_PREFIX + "Bash(touch:*)"), ex.text);
    const py = await ctxExecute.handler({ language: "python", code: "import os\nos.system('touch m1')" }, ctx);
    assert.equal(py.isError, true, py.text);
    const b = await ctxBatch.handler({ commands: ["echo hi", "touch m1"], queries: ["hi"] }, ctx);
    assert.equal(b.isError, true, b.text);
    assert.ok(b.text.startsWith(USER_DENY_REASON_PREFIX + "Bash(touch:*)"), b.text);
    assert.equal(existsSync(join(p, "m1")), false, "no denied command ran");
    const ask = await ctxExecute.handler({ language: "shell", code: "mkdir d1" }, ctx);
    assert.equal(ask.isError, true, ask.text);
    assert.ok(ask.text.includes("Bash(mkdir:*)"), ask.text);
    assert.equal(existsSync(join(p, "d1")), false);
    // The hook asked about call toolu_m1, the user said yes: the tool runs that call once.
    const MCP = "mcp__plugin_context-mode_context-mode__";
    const env = { HOME: h, USERPROFILE: h, PATH: process.env.PATH, CLAUDE_PROJECT_DIR: p };
    const input = { language: "shell", code: "mkdir d1" };
    const hook = await handleHook("claude-code", { hook_event_name: "PreToolUse", session_id: "s-m1", cwd: p, tool_name: MCP + "ctx_execute", tool_input: input, tool_use_id: "toolu_m1" }, env);
    assert.equal(JSON.parse(hook.stdout).hookSpecificOutput?.permissionDecision, "ask");
    const project = resolveProject("claude-code", { env, argv: [], cwd: p });
    const granted = await ctxExecute.handler(input, { ...toolCtx(p), project, callId: "toolu_m1" });
    assert.equal(granted.isError, false, granted.text);
    assert.equal(existsSync(join(p, "d1")), true);
    const again = await ctxExecute.handler({ language: "shell", code: "mkdir d2" }, { ...toolCtx(p), project, callId: "toolu_m1" });
    assert.equal(again.isError, true, "a grant is for one call: " + again.text);
    const other = await ctxExecute.handler({ language: "shell", code: "mkdir d3" }, { ...toolCtx(p), project, callId: "toolu_other" });
    assert.equal(other.isError, true, other.text);
    const fine = await ctxExecute.handler({ language: "shell", code: "echo fine" }, ctx);
    assert.equal(fine.isError, false, fine.text);
  });

  // M1: under CONTEXT_MODE_REQUIRE_SECURITY=1 rules that cannot be read fail closed in the tools too (ctx_index read them
  // as []), and the hook's failure fallback denies ctx_execute, ctx_batch and ctx_index instead of letting them through.
  test("[D-SEC-TOOL-RULES-1] M1: REQUIRE_SECURITY=1 fails closed in the tools and in the hook's failure fallback", async () => {
    const { h, p } = fresh("tools-m1-strict");
    writeSettings(h, "settings.json", "not json");
    writeFileSync(join(p, "a.md"), "# a\n");
    const saved = process.env[REQUIRE_SECURITY_ENV];
    process.env[REQUIRE_SECURITY_ENV] = "1";
    try {
      const ctx = toolCtx(p);
      const r = await ctxIndex.handler({ path: "a.md" }, ctx);
      assert.equal(r.isError, true, r.text);
      assert.equal(r.text, prefixToolNames(POLICY_UNREADABLE_LINE, ""), r.text);
      const { ctxExecute } = await import("../src/core/tools/execute.ts");
      assert.equal((await ctxExecute.handler({ language: "shell", code: "echo x" }, ctx)).isError, true);
      const MCP = "mcp__plugin_context-mode_context-mode__";
      for (const tool of ["ctx_execute", "ctx_batch", "ctx_index"]) {
        const out = failureOutput("claude-code", { hook_event_name: "PreToolUse", tool_name: MCP + tool, tool_input: {}, cwd: p }, new Error("boom"));
        assert.equal(JSON.parse(out.stdout).hookSpecificOutput?.permissionDecision, "deny", tool);
      }
      const search = failureOutput("claude-code", { hook_event_name: "PreToolUse", tool_name: MCP + "ctx_search", tool_input: {}, cwd: p }, new Error("boom"));
      assert.equal(search.stdout, "", "ctx_search reads no file and runs nothing: allowed");
      delete process.env[REQUIRE_SECURITY_ENV];
      const open = failureOutput("claude-code", { hook_event_name: "PreToolUse", tool_name: MCP + "ctx_execute", tool_input: {}, cwd: p }, new Error("boom"));
      assert.equal(open.stdout, "", "without the flag the fallback keeps the own tools reachable");
    } finally {
      if (saved === undefined) delete process.env[REQUIRE_SECURITY_ENV]; else process.env[REQUIRE_SECURITY_ENV] = saved;
    }
  });

  // M3: the hook resolved ctx_index(path) from its cwd and the tool from the worktree, so a rule on the worktree path
  // missed when the session's cwd was a subfolder. Both resolve from the worktree now, and the tool checks the path it
  // reads.
  test("[D-SEC-TOOL-RULES-1] M3: hook and tool resolve ctx_index(path) and ctx_execute(file) from the same dir", async () => {
    const { h, p } = fresh("tools-m3");
    mkdirSync(join(p, "sub"), { recursive: true });
    writeFileSync(join(p, "k.txt"), "M3KEY\n");
    writeFileSync(join(p, "sub", "k.txt"), "sub\n");
    // `//` + the real path (the hook resolves the worktree's real path); Windows writes the drive as `//c/...`.
    const real = realpathSync.native(join(p, "k.txt")).split("\\").join("/");
    const abs = process.platform === "win32" ? real[0].toLowerCase() + real.slice("C:".length) : real.slice("/".length);
    writeSettings(h, "settings.json", { permissions: { deny: ["Read(//" + abs + ")"] } });
    const MCP = "mcp__plugin_context-mode_context-mode__";
    const env = { HOME: h, USERPROFILE: h, PATH: process.env.PATH, CLAUDE_PROJECT_DIR: p };
    const hook = async (tool, tool_input) => {
      const out = await handleHook("claude-code", { hook_event_name: "PreToolUse", session_id: "s-m3", cwd: join(p, "sub"), tool_name: MCP + tool, tool_input }, env);
      return out.stdout === "" ? "allow" : JSON.parse(out.stdout).hookSpecificOutput?.permissionDecision;
    };
    assert.equal(await hook("ctx_index", { path: "k.txt" }), "deny", "the hook reads the path the tool reads");
    assert.equal(await hook("ctx_execute", { language: "python", code: "print(1)", file: "k.txt" }), "deny");
    const r = await ctxIndex.handler({ path: "k.txt" }, toolCtx(p));
    assert.equal(r.isError, true, r.text);
  });

});

describe("ADR-0001 PreToolUse routing (ported from v1)", () => {
  // serial: tests set the require-security env var.
  // PORT of tests/hooks/{core-routing,integration,require-security,tool-naming}.test.ts (cleanup-plan W1-hooks).
  // v1 asserted modify/updatedInput and nudge text; v2 decides deny or allow with no hint (ADR-0008 amendment
  // 2026-10-20, D-M7-RR-1/RR-2). Each case keeps the v1 input and the v1 allow/block verdict; the v1 issue is in the name.

  const CODEX = getAdapter("codex"); // no replace row: the size-guess denies stay (ADR-0001)
  const CC = getAdapter("claude-code");
  const ev = (name, input, extra = {}) => ({ event: "PreToolUse", agent: "codex", sessionId: "s1", cwd: process.cwd(), tool: { name, canonicalName: name, input }, ...extra });
  const bash = (command, deny = [], row = CODEX) => decide(ev("Bash", { command }), row, deny);
  const kind = (command) => bash(command).kind;

  test("core-routing: curl and wget are denied; the reason names the original command", () => {
    for (const c of ["curl https://example.com", "wget https://example.com/file.tar.gz"]) {
      const d = bash(c);
      assert.equal(d.kind, "deny", c);
      assert.ok(d.reason.includes(c), "reason carries the original command: " + c);
    }
  });

  test("core-routing #166: silent file output is allowed, stdout or non-silent output is denied", () => {
    for (const c of ["curl -sLo out.tar https://x.io/f", "curl -s --output out.tar https://x.io/f",
      "wget -q -O out.tar https://x.io/f", "curl -s https://x.io/f > out.tar",
      "curl -sLo out.tar https://x.io/f && tar xzf out.tar"]) assert.notEqual(kind(c), "deny", c);
    for (const c of ["curl -o - https://x.io/f", "curl -o out.tar https://x.io/f", "curl -s -v -o out.tar https://x.io/f",
      "curl -sLo out.tar https://x.io/f && curl https://x.io/g"]) assert.equal(kind(c), "deny", c);
  });

  test("core-routing: inline HTTP is denied (node fetch, python requests)", () => {
    assert.equal(kind(`node -e "fetch('https://x.io').then(r=>r.text()).then(console.log)"`), "deny");
    assert.equal(kind(`python3 -c "import requests; print(requests.get('https://x.io').text)"`), "deny");
  });

  test("core-routing #38 #406: gradle, mvn, sbt build commands are denied (tail-free alternative is ctx_execute)", () => {
    for (const c of ["./gradlew build", "gradle test", "mvn package", "./mvnw verify", "sbt compile", "./sbt test"]) assert.equal(kind(c), "deny", c);
  });

  // #1647 D-1647-WIN-LAUNCHER-1: on Windows the build tools and curl/wget are typed with their launcher names
  // (mvn.cmd, gradlew.bat, curl.exe) or as a quoted Windows path. They are the same commands: the same size-guess
  // deny, and the same silent-to-file and bounded-sink allows. Other words that only contain the name stay allowed.
  test("[#1647] D-1647-WIN-LAUNCHER-1: Windows launcher names (.cmd, .bat, .exe, a quoted Windows path) are the same build and curl commands", () => {
    for (const c of ["mvn.cmd package", "./mvnw.cmd verify", "gradle.bat test", "./gradlew.bat build", "GRADLEW.BAT build", "sbt.bat compile",
      '"C:\\Program Files\\Maven\\bin\\mvn.cmd" package', "curl.exe -s https://x.io/a.json", "wget.exe -qO- https://x.io/d.json",
      "sudo mvn.cmd package"]) assert.equal(kind(c), "deny", c);
    for (const c of ["curl.exe -sL -o out.bin https://x.io/f", "curl.exe -s https://x.io | head -c 200", "curl.exe -s https://x.io | head.exe -c 200",
      "wget.exe -q -O out.tar https://x.io/f", "echo mvn.cmd", "mvn.cmdx package", "ls gradlew.bat.bak", "notepad.exe build.gradle"]) assert.notEqual(kind(c), "deny", c);
  });

  test("core-routing: build-tool names inside quotes or longer words are not builds", () => {
    for (const c of ['echo "run gradle build later"', "ls gradle-wrapper-config", "echo mvnDocker"]) assert.notEqual(kind(c), "deny", c);
  });

  test("core-routing #463: bounded commands and npm install pass with no hint", () => {
    for (const c of ["git status", "mkdir -p out/dir", "npm install", "find / -name x"]) assert.deepEqual(bash(c), { kind: "allow" }, c);
  });

  test("core-routing/integration #241: Task, TaskCreate, TaskUpdate, Glob, WebSearch, Edit pass through", () => {
    for (const t of ["Task", "TaskCreate", "TaskUpdate", "Glob", "WebSearch", "Edit"]) assert.deepEqual(decide(ev(t, {}), CODEX, []), { kind: "allow" }, t);
  });

  test("integration WebFetch: denied, and the reason carries the URL", () => {
    const url = "https://example.com/some/page";
    const d = decide(ev("WebFetch", { url }), CODEX, []);
    assert.equal(d.kind, "deny");
    assert.equal(d.reason, denyMessage("webfetch", url, CODEX));
    assert.ok(d.reason.includes(url));
  });

  test("integration Security: user deny rule on sudo denies Bash and a ctx_execute shell body", () => {
    const rules = ["Bash(sudo:*)"];
    assert.equal(bash("sudo rm -rf /tmp/x", rules).reason, USER_DENY_REASON_PREFIX + "Bash(sudo:*)");
    assert.equal(bash("git status", rules).kind, "allow");
    assert.equal(decide(ev("ctx_execute", { language: "shell", code: "sudo ls" }), CODEX, rules).kind, "deny");
    // #1470 (D-1470-CODE-TEXT-1): code text is matched at every word start, so the word in a string is matched too;
    // a rule word inside a longer word is not.
    assert.equal(decide(ev("ctx_execute", { language: "python", code: "print('sudo')" }), CODEX, rules).kind, "deny");
    assert.equal(decide(ev("ctx_execute", { language: "python", code: "print('pseudo sudoers')" }), CODEX, rules).kind, "allow");
  });

  // #1433, ADR-0008 Q5 + impl/08 6.1 step 3: user deny checks the ctx_execute code for every language, not shell only.
  test("#1433: a Bash deny rule also matches ctx_execute code in python and javascript (reporter's rules)", () => {
    const rules = ["Bash(*secrets.env*)", "Read(**/secrets.env)"];
    const want = { kind: "deny", reason: USER_DENY_REASON_PREFIX + "Bash(*secrets.env*)" };
    for (const [language, code] of [
      ["python", "print(open('/home/u/project/secrets.env').read())"],
      ["python", "import os; os.system('cat /home/u/project/secrets.env')"],
      ["javascript", "console.log(require('fs').readFileSync('/home/u/project/secrets.env','utf8'))"],
    ]) {
      assert.deepEqual(decide(ev("ctx_execute", { language, code }), CC, rules), want, language + ": " + code);
    }
    assert.equal(decide(ev("ctx_execute", { language: "python", code: "print(open('README.md').read())" }), CC, rules).kind, "allow");
  });

  test("integration Security: ctx_execute file under a Read deny rule (.env) is denied, a safe path is not", () => {
    const rules = ["Read(.env)", "Read(**/.env)"];
    assert.equal(decide(ev("ctx_execute", { language: "python", code: "x", file: ".env" }), CODEX, rules).kind, "deny");
    assert.equal(decide(ev("ctx_execute", { language: "python", code: "x", file: "src/a.ts" }), CODEX, rules).kind, "allow");
  });

  test("integration Security: ctx_batch with one denied command is denied, all-allowed passes", () => {
    const rules = ["Bash(sudo:*)"];
    assert.equal(decide(ev("ctx_batch", { commands: ["ls", "sudo id"] }), CODEX, rules).kind, "deny");
    assert.equal(decide(ev("ctx_batch", { commands: ["ls", "pwd"] }), CODEX, rules).kind, "allow");
  });

  test("require-security #468: env=1 and unreadable policy denies every tool, Read included; env unset fails open", () => {
    const saved = process.env[REQUIRE_SECURITY_ENV];
    const savedWrite = process.stderr.write;
    process.stderr.write = () => true;
    try {
      process.env[REQUIRE_SECURITY_ENV] = "1";
      for (const t of ["Bash", "Read", "Grep"]) assert.deepEqual(decide(ev(t, { command: "ls", file_path: "a" }), CODEX, null), { kind: "deny", reason: prefixToolNames(POLICY_UNREADABLE_LINE, CODEX.toolNamePrefix) }, t);
      delete process.env[REQUIRE_SECURITY_ENV];
      assert.notEqual(decide(ev("Bash", { command: "ls" }), CODEX, null).kind, "deny");
      process.env[REQUIRE_SECURITY_ENV] = "1";
      assert.notEqual(decide(ev("Bash", { command: "ls" }), CODEX, []).kind, "deny"); // readable policy: normal
    } finally {
      process.stderr.write = savedWrite;
      if (saved === undefined) delete process.env[REQUIRE_SECURITY_ENV]; else process.env[REQUIRE_SECURITY_ENV] = saved;
    }
  });

  test("tool-naming #529 #683: every agent has a prefix; deny text names ctx_execute with that prefix", () => {
    const want = { "claude-code": "mcp__plugin_context-mode_context-mode__", codex: "mcp__context_mode__", gemini: "mcp_context-mode_",
      kiro: "mcp_context_mode_", vscode: "mcp_context-mode_", pi: "", opencode: "" };
    for (const id of AGENT_IDS) {
      const row = getAdapter(id);
      assert.equal(typeof row.toolNamePrefix, "string", id);
      if (id in want) assert.equal(row.toolNamePrefix, want[id], id);
      const msg = denyMessage("curl", "curl https://x.io", row);
      assert.ok(msg.includes("Tool: " + row.toolNamePrefix + "ctx_execute"), id);
    }
    assert.ok(denyMessage("webfetch", "https://x.io", CC).includes(CC.toolNamePrefix + "ctx_index"));
  });
});

// D-PRIVACY-NET-1 (owner 2026-11-01: "Konu Gateway section'ina gelene kadar free, local, privacy, no telemetry, forever vs daha cok
// vurgulayalim"). The README says "zero telemetry" and names every network call site in src. This guard keeps that line true:
// a new HTTP client, socket, DNS lookup, git network verb, gh or npm spawn anywhere in src fails here until it is listed below
// and in README "Security and privacy". Comment lines are skipped. Plain string search, no regex.
describe("ADR-0008 privacy: network call sites in src (D-PRIVACY-NET-1)", { concurrency: CONC }, () => {
  const ROOT = join(import.meta.dirname, "..");
  const MARKERS = ["node:http", "node:net", "node:tls", "node:dns", "node:dgram", "undici", "WebSocket", "XMLHttpRequest", "EventSource",
    "sendBeacon", "fetch(", "GIT_LS_REMOTE", "GIT_CLONE_ARGS", 'spawnSync("gh"', "spawnSync(npm"];
  // file -> markers it may hold, and why.
  const ALLOWED = {
    "src/cli/commands.ts": ['spawnSync("gh"', "spawnSync(npm"], // gh issue create after a keypress (debug report); npm i -g in `context-mode upgrade`
    "src/core/contracts/constants.ts": ["fetch(", "GIT_LS_REMOTE", "GIT_CLONE_ARGS"], // the constants themselves (FETCH_CALL is a deny pattern)
    "src/core/ops/doctor-env.ts": ["fetch(", "GIT_LS_REMOTE"], // doctor D1: GET <the registry npm uses: npm_config_registry or .npmrc, else registry.npmjs.org>/-/package/context-mode/dist-tags (#1645); after an npm failure, git ls-remote --tags --refs <release repo> v* (D-DOCTOR-D1-TAGS-1)
    "src/core/sandbox/fetch.ts": ["node:http", "node:net", "node:tls", "node:dns"], // ctx_index / ctx_fetch of a URL the agent asks for
  };
  const codeLines = (text) => text.split("\n").filter((l) => {
    const t = l.trim();
    return !(t.startsWith("//") || t.startsWith("*") || t.startsWith("/*"));
  });
  const scan = (files) => {
    const out = {};
    for (const [name, text] of Object.entries(files)) {
      const code = codeLines(text).join("\n");
      const hit = MARKERS.filter((m) => code.includes(m));
      if (hit.length) out[name] = hit;
    }
    return out;
  };
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));

  test("every network call site in src is on the allowed list, and every listed site still exists", () => {
    const files = {};
    for (const f of walk(join(ROOT, "src"))) {
      if (!(f.endsWith(".ts") || f.endsWith(".mjs") || f.endsWith(".js"))) continue;
      files[f.slice(ROOT.length + 1).split(sep).join("/")] = readFileSync(f, "utf8");
    }
    assert.deepEqual(scan(files), ALLOWED);
  });

  test("the scan finds a new call site and skips comment lines", () => {
    assert.deepEqual(scan({ "a.ts": 'const r = await fetch("https://x.io");\n', "b.ts": "// node:http in a comment\n * fetch( in a doc block\n" }), { "a.ts": ["fetch("] });
    assert.deepEqual(scan({ "c.ts": 'import { request } from "node:https";\nnew WebSocket(u);\n' }), { "c.ts": ["node:http", "WebSocket"] });
  });

  test("README names the zero telemetry line and each allowed call site", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    for (const need of ["Zero telemetry", "src/core/sandbox/fetch.ts", "git ls-remote", "gh issue create", "npm i -g context-mode", "D-PRIVACY-NET-1"]) {
      assert.ok(readme.includes(need), `README lacks ${need}`);
    }
  });
});
