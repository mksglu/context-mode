// ADR-0023 / PRD-setup: install docs facts and rules.
// Area: 0023-install-docs (docs/architecture/TEST-LAYOUT.md).
// Merged by ADR-0024 from 8 files (see docs/architecture/TEST-LAYOUT.md). One describe block per old file; test names are unchanged.
// Every block only reads files, so all run concurrently.

import { describe, test } from "node:test";
import { CONC } from "./_lib/concurrency.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NATIVE_HOSTS, OLD_FORMS, checkLines, checkNativePages, checkNoV1, checkOpencodeCommands, OPENCODE2_INSTALL, checkPages, checkPlainCommands, checkSimpleLines, checkSimplePages, docFiles, fencedBlocks, installSection, v1FreeFiles } from "../build/check-install-docs.mjs";
import { getAdapter } from "../src/adapters/table.ts";

describe("ADR-0023 install pages: lines and pages", { concurrency: CONC }, () => {
  // build/check-install-docs.mjs: docs/install/*.md fenced blocks must run as copied (owner rule 2026-10-21).

  const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "docs", "install");

  test("install-docs: a bad sample fails on every rule", () => {
    const bad = ["```json", '{"args":["/Users/you/.context-mode-app/server.mjs"]}', "npx -y context-mode", "node <path>/server.mjs",
      "node /opt/.context-mode-app/server.mjs", "C:\\Users\\you\\x", "```", "/Users/you outside a fence"].join("\n");
    const out = checkLines("a.md", bad).join("\n");
    for (const s of ["a.md:2 user path", "a.md:3 npx context-mode", "a.md:4 placeholder", "a.md:5 .context-mode-app path", "a.md:6 user path"]) assert.ok(out.includes(s), s);
    assert.ok(!out.includes("a.md:8"), "text outside a fence is not checked");
  });

  test("install-docs: a text fence that opens with a terminal call line is a transcript and passes; a plain text fence still fails (D-TIC-README-3)", () => {
    const shown = ["```text", '⏺ context-mode - ctx_resume (MCP)()', '  ⎿  <context_mode_state session="s" upto="2">', "```"].join("\n");
    assert.deepEqual(checkLines("t.md", shown), []);
    const plain = ["```text", "node <path>/server.mjs", "```"].join("\n");
    assert.ok(checkLines("t.md", plain).join("\n").includes("t.md:2 placeholder"));
  });

  test("install-docs: more user paths and placeholders fail", () => {
    const bad = ["```sh", "ls /home/you/.context-mode-app", '"Users\\\\you\\\\x"', "node <...>/server.mjs", "npx context-mode", "```"].join("\n");
    const out = checkLines("c.md", bad).join("\n");
    for (const s of ["c.md:2 user path", "c.md:3 user path", "c.md:4 placeholder", "c.md:5 npx context-mode"]) assert.ok(out.includes(s), s);
  });

  test("install-docs: config blocks need an agent variable, not $HOME or ~", () => {
    const cfg = ["```json", '{"command":["node","~/.context-mode-app/server.mjs"]}', '{"args":["$HOME/.context-mode-app/server.mjs"]}',
      '{"command":["node","{env:HOME}/.context-mode-app/server.mjs"]}', '{"args":["${extensionPath}${/}.context-mode-app"]}', "```"].join("\n");
    const out = checkLines("d.md", cfg);
    assert.equal(out.length, 2, out.join("\n"));
    assert.ok(out[0].startsWith("d.md:2 ") && out[1].startsWith("d.md:3 "));
  });

  test("install-docs: allowed path forms pass", () => {
    const ok = ["```sh", "git clone x ~/.context-mode-app", 'node "$HOME/.context-mode-app/server.mjs"',
      '"{env:HOME}/.context-mode-app/server.mjs"', 'a=p.join(h,".context-mode-app")', "```",
      "```powershell", 'git -C "$env:USERPROFILE\\.context-mode-app" pull', "```"].join("\n");
    assert.deepEqual(checkLines("b.md", ok), []);
  });

  test("install-docs: forms that do not expand as copied fail", () => {
    const bad = ["```sh", 'node "~/.context-mode-app/server.mjs"', 'git clone x "$env:USERPROFILE\\.context-mode-app"', "# change this part to your path", "```",
      "```powershell", "git clone x ~/.context-mode-app", 'node "%USERPROFILE%\\.context-mode-app\\server.mjs"', "```"].join("\n");
    const out = checkLines("e.md", bad).join("\n");
    for (const s of ["e.md:2 quoted ~", "e.md:3 Windows variable", "e.md:4 edit step", "e.md:7 ~ does not expand", "e.md:8 %USERPROFILE%"]) assert.ok(out.includes(s), s);
  });

  test("install-docs: the real docs pass", () => {
    const files = readdirSync(DIR).filter((f) => f.endsWith(".md"));
    assert.ok(files.length >= 11);
    assert.deepEqual(files.flatMap((f) => checkLines(f, readFileSync(path.join(DIR, f), "utf8"))), []);
  });

  test("install-docs: npm install of context-mode uses the plain name, @next fails", () => {
    const bad = checkLines("n.md", ["```sh", "npm i -g context-mode@next", "npm install -g context-mode@next && context-mode setup", "```"].join("\n")).join("\n");
    assert.ok(bad.includes("n.md:2 npm install") && bad.includes("n.md:3 npm install"), bad);
    assert.deepEqual(checkLines("n.md", ["```sh", "npm i -g context-mode && context-mode setup", "npm uninstall -g context-mode", "```"].join("\n")), []);
  });

  test("install-docs: the root README fences pass", () => {
    assert.deepEqual(checkLines("README.md", readFileSync(path.join(DIR, "..", "..", "README.md"), "utf8")), []);
  });

  // D-INST-4: npm route rules. A fenced `context-mode setup|doctor|upgrade` line may only use flags the CLI has.
  test("install-docs: a fenced context-mode command with an unknown flag fails", () => {
    const bad = checkLines("f.md", ["```sh", "context-mode setup --yes --agents codex", "context-mode setup --everything", "context-mode doctor --fix-all", "```"].join("\n")).join("\n");
    assert.ok(!bad.includes("f.md:2"), bad);
    assert.ok(bad.includes("f.md:3 unknown flag --everything") && bad.includes("f.md:4 unknown flag --fix-all"), bad);
    assert.deepEqual(checkLines("f.md", ["```sh", "context-mode setup --remove && npm rm -g context-mode", "context-mode upgrade --tag next --dry-run", "```"].join("\n")), []);
  });

  test("install-docs: page rules for the install page and the agent pages", () => {
    const good = "Node 24.15.0\n```sh\nnpm i -g context-mode && context-mode setup\ncontext-mode setup --remove && npm rm -g context-mode\n```\n";
    assert.deepEqual(checkPages({ "README.md": good, "codex.md": "run context-mode setup\n" }), []);
    const out = checkPages({ "README.md": "nothing", "codex.md": "## Install\n" }).join("\n");
    for (const s of ["README.md needs Node 24.15.0", "README.md needs the two-command install", "README.md needs the uninstall command", "codex.md needs context-mode setup"]) assert.ok(out.includes(s), s + "\n" + out);
  });

  test("install-docs: the real pages pass the page rules", () => {
    const pages = Object.fromEntries(readdirSync(DIR).filter((f) => f.endsWith(".md")).map((f) => [f, readFileSync(path.join(DIR, f), "utf8")]));
    assert.deepEqual(checkPages(pages), []);
  });
});

describe("ADR-0023 native install commands per host", { concurrency: CONC }, () => {
  // ADR-0023: every install page opens with the host's own native install command, then the native update command,
  // then "Check: `context-mode doctor`". Hosts with no native step shipped yet open with the npm fallback.

  const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const read = (...p) => readFileSync(path.join(REPO, ...p), "utf8");

  const NPM = ["npm i -g context-mode", "context-mode setup --agents"];
  // id -> [install block lines, update block lines]
  const NATIVE = {
    "claude-code": [["claude plugin marketplace add mksglu/context-mode", "claude plugin install context-mode@context-mode"], ["claude plugin update context-mode@context-mode"]],
    codex: [["codex plugin marketplace add mksglu/context-mode", "codex plugin add context-mode@context-mode"], ["codex plugin marketplace upgrade context-mode"]],
    gemini: [["gemini extensions install https://github.com/mksglu/context-mode"], ["gemini extensions update context-mode"]],
    qwen: [["qwen extensions install https://github.com/mksglu/context-mode:context-mode"], ["qwen extensions update context-mode"]],
    zcode: [["zcode plugins marketplace add mksglu/context-mode", "zcode plugins install context-mode@context-mode"], ["zcode plugins update context-mode@context-mode"]],
    pi: [["pi install npm:context-mode"], ["pi update --extensions"]],
    // D-OC2-NATIVE-CMD-1: OpenCode 2 first (@opencode/cli 2.2.5: `plugin add`, `plugin update`); the 1.19 form is a plain line after the block.
    // #1482: one update line per OpenCode version, each named in a trailing comment (opencode-ai 1.19.6 has no `plugin update`).
    opencode: [["opencode plugin add context-mode"], ["opencode plugin update                           # OpenCode 2", "opencode plugin context-mode --global --force    # OpenCode 1.19"]],
    // ADR-0026 M8 (D-OMP-DOCS-1): OMP's own verbs [run omp-r65-platform.md §7].
    omp: [["omp plugin install context-mode"], ["omp plugin upgrade context-mode"]],
  };
  const FALLBACK = ["copilot-cli", "vscode", "kiro"];

  test("install-native: each native page opens with the host's own command, then the update command", () => {
    for (const [id, [install, update]] of Object.entries(NATIVE)) {
      const blocks = fencedBlocks(installSection(read("docs", "install", `${id}.md`)));
      assert.deepEqual(blocks[0], install, `${id}.md first block`);
      assert.deepEqual(blocks[1], update, `${id}.md second block`);
    }
  });

  test("install-native: a host with no native step opens with the npm fallback and updates with context-mode upgrade", () => {
    for (const id of FALLBACK) {
      const blocks = fencedBlocks(installSection(read("docs", "install", `${id}.md`)));
      assert.deepEqual(blocks[0], ["npm i -g context-mode", `context-mode setup --agents ${id}`], `${id}.md first block`);
      assert.deepEqual(blocks[1], ["context-mode upgrade"], `${id}.md second block`);
    }
  });

  // D-OC2-NATIVE-CMD-1 (owner side, real @opencode/cli 2.2.5 in a temp HOME): `opencode plugin context-mode --global` is
  // 'Unknown subcommand "context-mode" for "opencode plugin"' plus 'Unrecognized flag: --global' on 2.x; it is the 1.19 form.
  test("install-native: opencode.md opens with the OpenCode 2 command and names the 1.19 form on its own line", () => {
    const page = read("docs", "install", "opencode.md");
    assert.equal(OPENCODE2_INSTALL, "opencode plugin add context-mode");
    const install = installSection(page);
    assert.ok(install.split("\n").some((l) => l.includes("1.19") && l.includes("opencode plugin context-mode --global")), "1.19 line");
    assert.ok(install.split("\n").some((l) => l.includes("1.19") && l.includes("opencode plugin context-mode --global --force")), "1.19 update line");
    const remove = page.slice(page.indexOf("\n## Remove\n"));
    assert.equal(fencedBlocks(remove)[0][0], "opencode plugin remove context-mode              # OpenCode 2", "native remove first (#1482: named OpenCode 2)");
  });

  // #1482 (@AlienAscension): on opencode-ai 1.19.6 the README line `opencode plugin add context-mode` prints help and
  // exits 1; `opencode plugin context-mode --global` exits 0. 1.19.6 has no `plugin remove` (help, exit 1), and
  // `plugin update` installs the npm package `update`. @opencode/cli 2.5.1: add, update and remove exit 0.
  const ocBlock = (text) => { const at = text.indexOf('<details id="install-opencode">'); return at < 0 ? "" : text.slice(at, text.indexOf("</details>", at)); };
  test("install-native: the README OpenCode block gives OpenCode 2 and OpenCode 1.19 each their own install, update and remove line (#1482)", () => {
    const lines = ocBlock(read("README.md")).split("\n");
    assert.ok(lines.length > 1, "README has the install-opencode block");
    const has = (...parts) => lines.some((l) => parts.every((p) => l.includes(p)));
    assert.ok(lines.includes(OPENCODE2_INSTALL), "OpenCode 2 install line");
    assert.ok(lines.some((l) => l.includes("1.19") && l.includes("opencode plugin context-mode --global") && !l.includes("--force")), "1.19 install line");
    assert.ok(has("1.19", "opencode plugin context-mode --global --force"), "1.19 update line");
    assert.ok(has("1.19", "context-mode setup --remove --agents opencode"), "1.19 remove line");
    assert.ok(has("OpenCode 2", "opencode plugin update"), "the update line names OpenCode 2");
    assert.ok(has("OpenCode 2", "opencode plugin remove context-mode"), "the remove line names OpenCode 2");
  });

  test("install-native: checkOpencodeCommands fails a README OpenCode block that has no 1.19 install line (#1482)", () => {
    const only2 = '<details id="install-opencode"><summary><b>OpenCode</b></summary>\n\n```sh\nopencode plugin add context-mode\n```\n\n</details>\n';
    const out = checkOpencodeCommands({ "README.md": only2 }).join("\n");
    assert.ok(out.includes("1.19"), "a README OpenCode block with only the OpenCode 2 line is a finding: " + out);
    const both = only2.replace("opencode plugin add context-mode\n", "opencode plugin add context-mode           # OpenCode 2\nopencode plugin context-mode --global      # OpenCode 1.19\n");
    assert.deepEqual(checkOpencodeCommands({ "README.md": both }), []);
  });

  test("install-native: opencode.md names the OpenCode versions the commands ran on, opencode-ai 1.19.6 and @opencode/cli 2.5.1 (#1482)", () => {
    const install = installSection(read("docs", "install", "opencode.md"));
    assert.ok(install.includes("1.19.6"), "opencode-ai npm latest is 1.19.6");
    assert.ok(install.includes("2.5.1"), "@opencode/cli npm latest is 2.5.1");
  });

  test("install-native: the real docs pass checkOpencodeCommands", () => {
    const names = ["README.md", "docs/install/README.md", "docs/install/opencode.md", "docs/architecture/release/NATIVE-INSTALL.md", "docs/architecture/release/HOOKS-FIRE.md", "docs/architecture/release/WINDOWS.md"];
    assert.deepEqual(checkOpencodeCommands(Object.fromEntries(names.map((n) => [n, read(...n.split("/"))]))), []);
  });

  test("install-native: checkOpencodeCommands fails the 1.19 form as the OpenCode 2 line, in a fence, a table row and the reply", () => {
    const fence = "# x\n\n## Install\n\n```sh\nopencode plugin context-mode --global\n```\n\nOpenCode 1.19: `opencode plugin context-mode --global`\n";
    const out = checkOpencodeCommands({ "docs/install/opencode.md": fence }).join("\n");
    assert.ok(out.includes("docs/install/opencode.md:6"), out);
    assert.ok(!out.includes("opencode.md:9"), "a line that names 1.19 is the 1.19 form, allowed: " + out);
    assert.ok(out.includes("first install line"), out);
    const row = "| OpenCode | `opencode plugin context-mode --global` | `opencode plugin context-mode --global --force` |\n";
    assert.equal(checkOpencodeCommands({ "README.md": row }).length, 1, "one row, one finding");
    assert.deepEqual(checkOpencodeCommands({ "README.md": "| OpenCode | `opencode plugin add context-mode` (1.19: `opencode plugin context-mode --global`) | `opencode plugin update` |\n" }), []);
  });

  test("install-native: checkNativePages fails an opencode page whose first block is the 1.19 form", () => {
    const bad = "# Install context-mode v2 on OpenCode\n\n## Install\n\n```sh\nopencode plugin context-mode --global\n```\n\n```sh\nopencode plugin update\n```\n\nCheck: `context-mode doctor`\n";
    assert.ok(checkNativePages({ "opencode.md": bad }).join("\n").includes("OpenCode 2 command"), "first block must be the OpenCode 2 command");
  });

  test("install-native: every page says check: context-mode doctor, names no prerelease tag, and has no node -e", () => {
    for (const id of [...Object.keys(NATIVE), ...FALLBACK]) {
      const text = read("docs", "install", `${id}.md`);
      const install = installSection(text);
      assert.ok(install.includes("Check: `context-mode doctor`"), `${id}.md lacks the check line`);
      assert.ok(!install.includes("prerelease tag"), `${id}.md still names the prerelease tag`);
      assert.ok(!text.includes("node -e"), `${id}.md has node -e`);
    }
  });

  // T52 (ADR-0026 M8, D-OMP-DOCS-1): omp is a native host; its page exists and names only OMP's own commands.
  test("install-native: T52 omp is a native host and docs/install/omp.md names OMP's own install, update and remove", () => {
    assert.ok(NATIVE_HOSTS.includes("omp"), "NATIVE_HOSTS has omp");
    assert.ok(existsSync(path.join(REPO, "docs", "install", "omp.md")), "docs/install/omp.md exists");
    const page = read("docs", "install", "omp.md");
    for (const c of ["curl -fsSL https://omp.sh/install | sh", "irm https://omp.sh/install.ps1 | iex", "omp plugin install context-mode",
      "omp plugin upgrade context-mode", "omp update", "omp plugin uninstall context-mode"]) assert.ok(fencedBlocks(page).flat().includes(c), `omp.md fence: ${c}`);
    assert.equal(fencedBlocks(page.slice(page.indexOf("\n## Remove\n")))[0][0], "omp plugin uninstall context-mode", "native remove first");
    for (const bad of ["npm:context-mode", "context-mode@next", "#release", "PI_CODING_AGENT_DIR"]) assert.ok(!page.includes(bad), `omp.md has ${bad}`);
    const list = read("docs", "install", "README.md");
    assert.ok(list.includes("11 agents") && !list.includes("10 agents"), "docs/install/README.md says 11 agents");
    assert.ok(list.includes("| OMP | `omp plugin install context-mode` | `omp plugin upgrade context-mode` |"), "docs/install/README.md OMP row");
  });

  // ADR-0026 M8 (D-OMP-DOCS-1): the architecture docs name OMP as the 11th agent with its own verbs.
  test("install-native: T52 ADR-0023, PRD, TECH-SPEC, 01-contracts, 12-plugins and DEVIATIONS name OMP (D-OMP-DOCS-1)", () => {
    const a23 = read("docs", "architecture", "adr", "ADR-0023-native-install.md");
    assert.ok(a23.includes("| omp | `omp plugin install context-mode` |") && a23.includes("`omp plugin upgrade context-mode`"), "ADR-0023 omp row");
    const prd = read("docs", "architecture", "PRD.md");
    assert.ok(prd.includes("11 agents") && prd.includes("| OMP | in-process plugin |"), "PRD agent table");
    const spec = read("docs", "architecture", "TECH-SPEC.md");
    assert.ok(spec.includes("**[D] Agents (11):**") && spec.includes("OpenCode 2, OMP."), "TECH-SPEC agent list");
    assert.ok(read("docs", "architecture", "modules", "01-contracts.md").includes('"pi","opencode","omp"] as const'), "01-contracts AGENT_IDS");
    assert.ok(read("docs", "architecture", "modules", "12-plugins.md").includes("ADR-0026"), "12-plugins names the OMP plugin");
    assert.ok(read("docs", "architecture", "DEVIATIONS.md").includes("| D-OMP-DOCS-1 |"), "DEVIATIONS row");
  });

  test("install-native: the real pages pass checkNativePages", () => {
    const pages = Object.fromEntries([...Object.keys(NATIVE), ...FALLBACK].map((id) => [`${id}.md`, read("docs", "install", `${id}.md`)]));
    assert.deepEqual(checkNativePages(pages), []);
  });

  test("install-native: checkNativePages fails a page that opens with the npm route on a native host, or lacks check or update", () => {
    const bad = "# Install context-mode v2 on Codex\n\n## Install\n\n```sh\nnpm i -g context-mode\ncontext-mode setup --agents codex\n```\n\n## What setup changes\n";
    const out = checkNativePages({ "codex.md": bad }).join("\n");
    for (const s of ["codex.md first block is the npm route", "codex.md needs an update block", "codex.md needs Check: `context-mode doctor`"]) assert.ok(out.includes(s), s + "\n" + out);
    const fb = checkNativePages({ "kiro.md": bad.replace("Codex", "Kiro") }).join("\n");
    assert.ok(!fb.includes("first block is the npm route"), "a fallback host may open with npm: " + fb);
  });

  test("install-native: both README files list every host with its native install and update command", () => {
    for (const file of [["README.md"], ["docs", "install", "README.md"]]) {
      const text = read(...file);
      for (const [id, [install, update]] of Object.entries(NATIVE)) {
        // D-README-FIX-1: README.md shows the install commands as fence lines, so it checks the plain command.
        // #1482: the table cell holds the command without the page's trailing host version comment.
        for (const cmd of [...install, ...update]) assert.ok(text.includes(file.length === 1 ? cmd : `\`${cmd.split("  # ")[0].trimEnd()}\``), `${file.join("/")} lacks ${cmd} (${id})`);
      }
      assert.ok(!text.includes("prerelease tag") && !text.includes("current 2.0 release tag"), `${file.join("/")} still names the preview tag`);
      assert.ok(text.includes("context-mode doctor"), `${file.join("/")} lacks doctor`);
      assert.ok(!text.includes("node -e"), `${file.join("/")} has node -e`);
    }
  });

  // Trunk on main (merge-day ticket): main holds v2 and is the only source, so every command a user copies is the
  // host's own plain command: no release ref, no @next, no "Until/After v2 is on main" note, no switch step.
  test("install-native: no doc holds an old release-branch or preview form", () => {
    const pages = Object.fromEntries(docFiles(REPO).map((f) => [path.relative(REPO, f), readFileSync(f, "utf8")]));
    assert.deepEqual(checkPlainCommands(pages), []);
    for (const id of ["claude-code", "codex", "gemini", "qwen"]) assert.ok(!read("docs", "install", `${id}.md`).includes("Already installed from GitHub?"), `${id}.md still has the switch step`);
  });

  test("install-native: checkPlainCommands fails each old form and passes the plain commands", () => {
    const old = {
      "a.md": "```sh\nclaude plugin marketplace add mksglu/context-mode#release\n```",
      "b.md": "| Codex | `codex plugin marketplace add mksglu/context-mode@release` |",
      "c.md": "`gemini extensions install https://github.com/mksglu/context-mode --ref release`",
      "d.md": "```sh\nnpm i -g context-mode@next\n```",
      "e.md": "Until v2 is on `main`, `main` holds the old build.",
      "f.md": "After v2 is on main: `claude plugin marketplace add mksglu/context-mode`",
    };
    for (const [name, text] of Object.entries(old)) assert.equal(checkPlainCommands({ [name]: text }).length, 1, name + " must fail");
    assert.equal(OLD_FORMS.length, 6);
    const plain = {
      "a.md": "```sh\nclaude plugin marketplace add mksglu/context-mode\nclaude plugin install context-mode@context-mode\n```",
      "b.md": "| Codex | `codex plugin marketplace add mksglu/context-mode`, then `codex plugin add context-mode@context-mode` |",
      "c.md": "`gemini extensions install https://github.com/mksglu/context-mode`",
      "d.md": "```sh\nqwen extensions install https://github.com/mksglu/context-mode:context-mode\npi install npm:context-mode\nnpm i -g context-mode\n```",
    };
    assert.deepEqual(checkPlainCommands(plain), []);
  });

  // D-INSTALL-GUARD-1 (handoff Leak 5, P0.2): an agent handed the GitHub link reads the root install.md. It names this repo
  // as the Local OSS Plugin, copies each agent's own install and remove lines from docs/install, keeps the Private AI
  // Gateway command behind a guard line, and says never to delete ~/.context-mode (both products keep files there).
  const GUARD = "Never run `npx @context-mode/cli` unless the user explicitly asked for the Private AI Gateway (hosted or self-hosted).";
  const KEEP_HOME = "Never run `rm -rf ~/.context-mode`";
  const GW_OFF = "`npx @context-mode/cli disconnect`, then `npx @context-mode/cli logout`";
  const samplePages = {
    "claude-code.md": "# Claude Code\n\n## Install\n\n```sh\nclaude plugin marketplace add mksglu/context-mode\nclaude plugin install context-mode@context-mode\n```\n\n## Remove\n\n```sh\nclaude plugin marketplace remove context-mode\n```\n",
    "kiro.md": "# Kiro\n\n## Install\n\n```sh\nnpm i -g context-mode\ncontext-mode setup --agents kiro\n```\n\n## Remove\n\n```sh\ncontext-mode setup --remove --agents kiro\n```\n",
    "README.md": "# Install\n\n## Uninstall\n\n```sh\ncontext-mode setup --remove\nnpm rm -g context-mode\n```\n",
  };
  const sampleInstall = (o = {}) => [
    "# Install Context Mode (Local OSS Plugin)", "",
    o.guard ?? GUARD, "That command signs in to a Private AI Gateway account.", "",
    "## Claude Code", "", "```sh", ...(o.claude ?? ["claude plugin marketplace add mksglu/context-mode", "claude plugin install context-mode@context-mode"]), "```", "",
    "Remove:", "", "```sh", ...(o.claudeRemove ?? ["claude plugin marketplace remove context-mode"]), "```", "",
    "## Kiro", "", "```sh", "npm i -g context-mode", "context-mode setup --agents kiro", ...(o.extra ?? []), "```", "",
    "```sh", "context-mode setup --remove --agents kiro", "```", "",
    "## Remove", "", "```sh", "context-mode setup --remove", "```", "",
    o.gwOff ?? `Remove the Private AI Gateway: ${GW_OFF}.`, ...(o.more ?? []),
    o.home ?? `${KEEP_HOME}: the Local OSS Plugin and the Private AI Gateway CLI both keep files there.`, "",
  ].join("\n");

  test("install-md: checkInstallMd passes a good sample and fails each gap (D-INSTALL-GUARD-1)", async () => {
    const { checkInstallMd } = await import("../build/check-install-docs.mjs");
    assert.equal(typeof checkInstallMd, "function", "build/check-install-docs.mjs exports checkInstallMd");
    assert.deepEqual(checkInstallMd(sampleInstall(), samplePages), []);
    const gaps = {
      "no guard line": { guard: "Use the Gateway when you like." },
      "no ~/.context-mode warning": { home: "Clean up as you like." },
      "an agent install line is missing": { claude: ["claude plugin marketplace add mksglu/context-mode"] },
      "an agent remove line is missing": { claudeRemove: [] },
      "a fenced line that no docs/install page has": { extra: ["npm i -g context-mode@latest"] },
      "the Gateway command in a fence": { extra: ["npx @context-mode/cli"] },
      "logout before disconnect": { gwOff: "Remove the Private AI Gateway: `npx @context-mode/cli logout`, then `npx @context-mode/cli disconnect`." },
      "the Gateway command on a line that is not the guard or the removal": { more: ["Or run `npx @context-mode/cli` to get the Gateway."] },
    };
    for (const [why, o] of Object.entries(gaps)) assert.ok(checkInstallMd(sampleInstall(o), samplePages).length > 0, `${why} must fail`);
    assert.ok(checkInstallMd(sampleInstall(gaps["an agent install line is missing"]), samplePages).join("\n").includes("claude-code"), "the miss names the agent page");
  });

  test("install-md: the root install.md names the Local OSS Plugin and carries every agent's own install and remove lines from docs/install (D-INSTALL-GUARD-1)", async () => {
    const { checkInstallMd } = await import("../build/check-install-docs.mjs");
    assert.ok(existsSync(path.join(REPO, "install.md")), "the repo root has install.md");
    const text = read("install.md");
    assert.equal(text.split("\n")[0], "# Install Context Mode (Local OSS Plugin)");
    for (const need of [GUARD, KEEP_HOME, GW_OFF, "context-mode setup --remove", "docs/install/README.md#uninstall", "Private AI Gateway"]) assert.ok(text.includes(need), `install.md lacks ${need}`);
    const pages = Object.fromEntries(readdirSync(path.join(REPO, "docs", "install")).filter((f) => f.endsWith(".md")).map((f) => [f, read("docs", "install", f)]));
    assert.deepEqual(checkInstallMd(text, pages), []);
    // Every agent's native install line, word for word (the 11 pages).
    for (const [id, [install]] of Object.entries(NATIVE)) for (const cmd of install) assert.ok(text.includes(cmd), `install.md lacks ${cmd} (${id})`);
    for (const id of FALLBACK) assert.ok(text.includes(`context-mode setup --agents ${id}`), `install.md lacks the npm route for ${id}`);
    // The checker's default run and the simple-line rules cover install.md.
    assert.ok(docFiles(REPO).map((f) => path.relative(REPO, f)).includes("install.md"), "docFiles includes install.md");
  });

  test("install-md: the docs/install Uninstall section keeps ~/.context-mode and removes the Gateway with disconnect, then logout (D-INSTALL-GUARD-1)", () => {
    const text = read("docs", "install", "README.md");
    const start = text.indexOf("\n## Uninstall\n");
    assert.ok(start >= 0, "docs/install/README.md has ## Uninstall");
    const rest = text.slice(start + 1);
    const section = rest.slice(0, rest.indexOf("\n## ", 3));
    assert.ok(section.includes(KEEP_HOME), "the Uninstall section warns: never rm -rf ~/.context-mode");
    const off = section.indexOf("npx @context-mode/cli disconnect");
    const out = section.indexOf("npx @context-mode/cli logout");
    assert.ok(off >= 0 && out > off, "the Uninstall section removes the Gateway with disconnect, then logout");
  });

  // Z-WIN-6, D-WIN-ZCODE-HOME-1: ZCode has no Windows page of its own; the install page must say where the files go on Windows.
  test("install-native: the zcode page names the Windows config.json and skills paths and the home rule", () => {
    const text = read("docs", "install", "zcode.md");
    assert.ok(text.includes("%USERPROFILE%\\.zcode\\cli\\config.json"), "zcode.md lacks the Windows config.json path");
    assert.ok(text.includes("%USERPROFILE%\\.zcode\\skills"), "zcode.md lacks the Windows skills path");
    assert.ok(/ignores `?HOME`?/.test(text), "zcode.md must say ZCode ignores HOME on Windows");
  });
});

describe("ADR-0023 pi and Gemini pages", { concurrency: CONC }, () => {
  // D-FU-RM-DOCS-1: Pi and Gemini install guides must match release 05e97724.

  const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
  const section = (md, h) => md.split("## " + h)[1].split("\n## ")[0];

  test("gemini guide installs with the extension (method 1)", () => {
    const md = read("docs/install/gemini.md");
    assert.ok(section(md, "Install").includes("gemini extensions install https://github.com/mksglu/context-mode"));
    assert.doesNotMatch(md, /It does not work yet/);
    assert.match(md, /gemini extensions update context-mode/);
    assert.match(md, /gemini extensions uninstall context-mode/);
    assert.match(read("docs/install/README.md"), /\| Gemini CLI \| `gemini extensions install https:\/\/github\.com\/mksglu\/context-mode` \| `gemini extensions update context-mode` \|/);
  });

  test("pi guide does not claim a missing package.json or a /ctx-doctor command in Pi", () => {
    const md = read("docs/install/pi.md");
    assert.doesNotMatch(md, /no `package\.json` with a `pi` key/);
    assert.doesNotMatch(md, /run `\/ctx-doctor`/);
    assert.doesNotMatch(md, /run `\/ctx-doctor`, then `\/ctx-upgrade`/);
    assert.doesNotMatch(md, /Pi does not know `\/ctx-doctor`/);
    assert.match(md, /05e97724/);
  });

  test("no install guide cites the old release commit 0438537 or 87a17f8", () => {
    for (const f of ["README", "pi", "gemini", "qwen", "codex"]) {
      const md = read(`docs/install/${f}.md`);
      assert.doesNotMatch(md, /commit 0438537|commit 87a17f8|commit 0438537; Qwen/, f);
    }
  });
});

describe("ADR-0023 Qwen and Kiro pages", { concurrency: CONC }, () => {
  // D-FU-RM-QWEN-2 and D-FU-RM-KIRO-2: install guide text for Qwen Code and Kiro must match the release build.

  const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
  const INSTALL = "qwen extensions install https://github.com/mksglu/context-mode:context-mode";

  test("qwen guide installs with the extension (method 1), which registers the server and the hooks", () => {
    const md = read("docs/install/qwen.md");
    const install = md.split("## Install")[1].split("\n## ")[0];
    assert.ok(install.includes(INSTALL), "Install section lacks the extension install command");
    assert.doesNotMatch(install, /qwen mcp add/, "Install section still uses qwen mcp add");
    assert.doesNotMatch(md, /It does not work yet/, "guide still says the extension install is broken");
    assert.match(md, /qwen extensions uninstall context-mode/);
    assert.match(md, /qwen extensions update context-mode/);
    const readme = read("docs/install/README.md");
    assert.match(readme, /\| Qwen Code \| `qwen extensions install https:\/\/github\.com\/mksglu\/context-mode:context-mode` \| `qwen extensions update context-mode` \|/, "README row for Qwen Code does not name the extension command");
  });

  test("kiro guide does not claim the release hook file uses PromptSubmit or that hook.mjs drops UserPromptSubmit", () => {
    const md = read("docs/install/kiro.md");
    assert.doesNotMatch(md, /uses the trigger `PromptSubmit`/);
    assert.doesNotMatch(md, /drops `UserPromptSubmit`/);
    assert.doesNotMatch(md, /\(SessionStart, PromptSubmit\)/);
    assert.doesNotMatch(read("docs/install/README.md"), /must accept the event name `UserPromptSubmit`/);
  });
});

describe("ADR-0023 simple wording", { concurrency: CONC }, () => {
  // build/check-install-docs.mjs simple rules (owner 2026-10-25): users never type paths, JSON or scripts.
  // A docs code block must not hold `node -e`, `npm root -g`, `$(...)` or a path under a home dir; a shell line is
  // at most 100 chars; every install page names the two-command path or `context-mode setup --agents`.

  const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const DIR = path.join(REPO, "docs", "install");

  test("install-docs-simple: scripts, npm root -g, $(...) and home paths in a code block fail", () => {
    const bad = ["```sh", "node -e 'require(\"fs\")'", 'claude mcp add x -- node "$(npm root -g)/context-mode/server.mjs"',
      "ls $(pwd)", "cat ~/.vscode/mcp.json", 'node "$HOME/.context-mode-app/server.mjs"', "type %USERPROFILE%\\x", "```",
      "```json", '{"command":"/Users/me/.nvm/bin/node"}', '{"args":["{env:HOME}/x"]}', "```",
      "```powershell", 'node "$env:USERPROFILE\\x"', "```", "outside a fence: node -e 1 and ~/.codex"].join("\n");
    const out = checkSimpleLines("s.md", bad).join("\n");
    for (const s of ["s.md:2 node -e", "s.md:3 npm root -g", "s.md:3 $(...)", "s.md:4 $(...)", "s.md:5 home path", "s.md:6 home path",
      "s.md:7 home path", "s.md:10 home path", "s.md:11 home path", "s.md:14 home path"]) assert.ok(out.includes(s), s + "\n" + out);
    assert.ok(!out.includes("s.md:16"), "text outside a fence is not checked");
  });

  test("install-docs-simple: a shell line over 100 chars fails; 100 passes", () => {
    const long = "context-mode setup --agents " + "x".repeat(73); // 101
    const ok = "context-mode setup --agents " + "x".repeat(72); // 100
    const out = checkSimpleLines("l.md", ["```sh", long, ok, "```", "```powershell", long, "```", "```", long, "```"].join("\n")).join("\n");
    assert.ok(out.includes("l.md:2 line over 100 chars"), out);
    assert.ok(!out.includes("l.md:3"), out);
    assert.ok(out.includes("l.md:6 line over 100 chars") && out.includes("l.md:9 line over 100 chars"), out);
  });

  test("install-docs-simple: the simple forms pass", () => {
    const ok = ["```sh", "npm i -g context-mode", "context-mode setup", "context-mode setup --agents codex",
      "context-mode setup --print codex", "claude plugin marketplace add mksglu/context-mode", "context-mode doctor", "```"].join("\n");
    assert.deepEqual(checkSimpleLines("ok.md", ok), []);
  });

  test("install-docs-simple: every page has the two-command path or setup --agents", () => {
    const two = "```sh\nnpm i -g context-mode\ncontext-mode setup\n```\n";
    // A full agent page (the next test covers --print and --remove); this test is about the install command only.
    const full = "```sh\ncontext-mode setup --agents codex\n```\ncontext-mode setup --print codex\ncontext-mode setup --remove --agents codex\n";
    assert.deepEqual(checkSimplePages({ "README.md": two, "codex.md": full }), []);
    const out = checkSimplePages({ "README.md": "```sh\nnpm i -g context-mode\n```\n", "codex.md": "run context-mode setup\n" }).join("\n");
    assert.ok(out.includes("README.md needs the two-command path"), out);
    assert.ok(out.includes("codex.md needs the two-command path or context-mode setup --agents"), out);
  });

  test("install-docs-simple: every agent page names setup --print and setup --remove --agents for its id", () => {
    const page = "```sh\ncontext-mode setup --agents codex\n```\nRun context-mode setup --print codex.\n```sh\ncontext-mode setup --remove --agents codex\n```\n";
    assert.deepEqual(checkSimplePages({ "codex.md": page }), []);
    const out = checkSimplePages({ "codex.md": "```sh\ncontext-mode setup --agents codex\n```\n" }).join("\n");
    assert.ok(out.includes("codex.md needs context-mode setup --print codex"), out);
    assert.ok(out.includes("codex.md needs context-mode setup --remove --agents codex"), out);
  });

  test("install-docs-simple: the real docs pass (install pages, README, top-level docs, CONTRIBUTING)", () => {
    const files = docFiles(REPO);
    assert.ok(files.length >= 13, files.join(","));
    const bad = files.flatMap((f) => checkSimpleLines(path.relative(REPO, f), readFileSync(f, "utf8")));
    assert.deepEqual(bad, []);
    const pages = Object.fromEntries(readdirSync(DIR).filter((f) => f.endsWith(".md")).map((f) => [f, readFileSync(path.join(DIR, f), "utf8")]));
    pages["README.md"] = readFileSync(path.join(REPO, "README.md"), "utf8");
    assert.deepEqual(checkSimplePages(pages), []);
  });

  // New-user test round 2 (D-INST-7): a script or CI run has no TTY, so setup exits 2 unless --yes is given.
  test("install-docs-simple: every agent page says --yes for a run with no terminal, before 'What setup changes'", () => {
    const ids = readdirSync(DIR).filter((f) => f.endsWith(".md") && f !== "README.md").map((f) => f.replace(/\.md$/, ""));
    assert.ok(ids.length >= 10, ids.join(","));
    for (const id of ids) {
      const text = readFileSync(path.join(DIR, `${id}.md`), "utf8");
      const install = text.slice(0, text.indexOf("## What setup changes"));
      assert.ok(/no terminal/i.test(install) && install.includes("`--yes`"), `${id}.md: Install section must say --yes for a run with no terminal`);
    }
    const readme = readFileSync(path.join(DIR, "README.md"), "utf8");
    assert.ok(/no terminal/i.test(readme.slice(0, readme.indexOf("## What setup does"))), "README.md Install section must say --yes for a run with no terminal");
  });

  test("install-docs-simple: the codex page explains the Auth 'Unsupported' column of codex mcp list", () => {
    const text = readFileSync(path.join(DIR, "codex.md"), "utf8");
    assert.ok(/Unsupported/.test(text.slice(text.indexOf("## Verify"), text.indexOf("## Remove"))));
  });
});

describe("ADR-0023 source install", { concurrency: CONC }, () => {
  // New-user finding (2026-10-25): `npm pack` at the repo root gives a package with no bin, so `context-mode` is missing.
  // The repo root is the dev package. The user package is the release tree from build/build.mjs. The docs must say so.

  const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
  const read = (...p) => readFileSync(path.join(REPO, ...p), "utf8");

  test("install-docs-source: the install README has a From source section with the build and the local install", () => {
    const text = read("docs", "install", "README.md");
    assert.match(text, /^## From source$/m);
    const section = text.split(/^## From source$/m)[1].split(/^## /m)[0];
    assert.ok(section.includes("node build/build.mjs --out release-out"), section);
    assert.ok(section.includes("npm i -g ./release-out"), section);
    assert.ok(section.includes("context-mode --version"), section);
    assert.match(section, /repo root[^\n]*no `?bin`?|no `?bin`?[^\n]*repo root/i, "must say the repo root has no bin");
  });

  test("install-docs-source: a missing command has a Troubleshooting step", () => {
    const text = read("docs", "install", "README.md");
    const t = text.split(/^## Troubleshooting$/m)[1].split(/^## /m)[0];
    assert.ok(t.includes("command not found"), t);
    assert.ok(t.includes("npm prefix -g"), t);
  });

  test("install-docs-source: package.json has a build:release script for the user package", () => {
    const pkg = JSON.parse(read("package.json"));
    assert.equal(pkg.scripts["build:release"], "node build/build.mjs --out release-out");
  });
});

describe("ADR-0023 no v1 text in docs", { concurrency: CONC }, () => {
  // D-V1OUT-1 (owner 2026-10-25): users see one product. The word "v1" must not appear in README.md, docs/install/**,
  // src/prompt/**, issue templates or CLI help/output. bench/evidence/** and docs/architecture/** are exempt.

  const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

  test("v1-out: the word v1 fails in any case; v10, ev1 and @1 pass", () => {
    const out = checkNoV1("a.md", ["fine", "from v1 to new", "V1 leftovers", "rollback-to-v1", "v10 ev1 context-mode@1"].join("\n")).join("\n");
    for (const s of ["a.md:2", "a.md:3", "a.md:4"]) assert.ok(out.includes(s), s + "\n" + out);
    assert.ok(!out.includes("a.md:1") && !out.includes("a.md:5"), out);
  });

  test("v1-out: the file list covers README, install docs, prompts and issue templates, not benchmarks or docs/architecture", () => {
    const files = v1FreeFiles(REPO).map((f) => path.relative(REPO, f).split(path.sep).join("/"));
    for (const must of ["README.md", "install.md", "docs/install/README.md", "docs/install/codex.md", "src/prompt/instructions.md", ".github/ISSUE_TEMPLATE/bug.yml", "e2e/golden/cli/help-main.txt"]) assert.ok(files.includes(must), must);
    assert.ok(files.every((f) => !f.startsWith("bench/evidence/") && !f.startsWith("docs/architecture/")), files.join(","));
  });

  test("v1-out: the real user-facing files have no v1 mention", () => {
    const bad = v1FreeFiles(REPO).flatMap((f) => checkNoV1(path.relative(REPO, f), readFileSync(f, "utf8")));
    assert.deepEqual(bad, []);
  });
});

describe("ADR-0023 VS Code hooks limits", { concurrency: CONC }, () => {
  // tests/repo/install-docs-vscode-hooks.test.mjs
  // D-NI-VSCODE-DOC-1: setup writes the VS Code hooks to ~/.copilot/hooks/context-mode-vscode.json (src/adapters/table.ts
  // hookChannel home-file, src/setup/hook-shapes.ts flatShape with "timeout"). The Known limits line said the opposite.


  const REPO = path.join(import.meta.dirname, "..");
  const doc = readFileSync(path.join(REPO, "docs", "install", "vscode.md"), "utf8");
  const limits = doc.split("## Known limits")[1]?.split("\n## ")[0] ?? "";

  test("[D-NI-VSCODE-DOC-1] vscode.md does not say setup writes no hook file", () => {
    assert.ok(!doc.includes("Setup writes no hook file"), "stale line still in docs/install/vscode.md");
  });

  test("[D-NI-VSCODE-DOC-1] vscode.md Known limits names the hook file setup writes and its shape", () => {
    const ch = getAdapter("vscode").hookChannel;
    assert.equal(ch.kind, "home-file");
    const file = "~/" + ch.path;
    assert.ok(limits.includes(file), `Known limits must name ${file}`);
    for (const w of ["`version: 1`", "`type: \"command\"`", "`timeout`", "--agent vscode"]) assert.ok(limits.includes(w), `Known limits must name ${w}`);
  });
});
