// impl/05 §3 (ctx_index), §4 (SSRF lives in sandbox/fetch.ts), impl/00 §4 (indexText), DECISIONS-r9 M23
// (ONE_OF_INPUT text from the canonical 00 §3.3 table), DEVIATIONS D-M2-1 (ftsInsert owns the id and
// the write batches), D-M2-2 (journal facts on the reply), D-M2-6 (capBytes is a final bound), D-M2-T8-1,
// ADR-0009 §8.2 + D-M4-arch-5 (a user label "decision" is stored as "decision (user)").
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { z } from "zod/v4";
import { DECISION_SOURCE, DECISION_USER_LABEL, ECHO_MAX_BYTES, EXEC_TIMEOUT_MS, OUTPUT_CAP, USER_DENY_REASON_PREFIX } from "../contracts/constants.ts";
import { CtxError } from "../contracts/errors.ts";
import type { CtxIndexInput, DbHandle, ProjectContext, SourceKind, ToolContext, ToolReply } from "../contracts/types.ts";
import { walkDir } from "../index/walk.ts";
import { allowedRootOf } from "../project/contain.ts";
import { capBytes } from "../sandbox/cap.ts";
import { bodyText, safeFetch } from "../sandbox/fetch.ts";
import { unknownField } from "./search.ts";
import { closeDb, openDb } from "../store/db.ts";
import { documentSources, dropSources, indexedLabelLine, pathLabel, sameChunks, shownLabel, sourceHandle, touchSource, type DocumentSource } from "../store/fts.ts";
import { indexText, storeText, type ChunkKind } from "../index/text.ts";
import { chunkText, hasMdStructure } from "../index/chunk.ts";
import { htmlToReadable } from "../index/html-text.ts";
import { RAW_LABEL_SUFFIX } from "../store/fts.ts";
import { matchesAnyDenyPattern, readUserRules, ruleDirsOf } from "../policy/user-deny.ts";

export type { CtxIndexInput } from "../contracts/types.ts";
export { indexText };

export const ctxIndexSchema = z.object({
  path: z.string().optional(),
  content: z.string().optional(),
  url: z.string().optional(),
  source: z.string().optional(),
}, { error: unknownField }).strict(); // 00 §5.2 step 1: the SDK's isError line is UNKNOWN_FIELD

// The three input fields, in the order the error line names them.
const INPUT_FIELDS = ["path", "content", "url"] as const;
// File-name and media-type facts of the formats chunkText reads (not tunables).
const EXT_KIND: Readonly<Record<string, ChunkKind>> = Object.freeze({ ".md": "md", ".html": "html", ".htm": "html" });
const TYPE_KIND: Readonly<Record<string, ChunkKind>> = Object.freeze({ "text/html": "html", "text/markdown": "md" });
const DEFAULT_CONTENT_LABEL = "content";
const utf8 = new TextDecoder("utf-8", { fatal: true });

// One text to index. `read` runs only when the item is stored, so a folder never holds every file at once.
// doc: the label is the path or URL itself, one document, so indexing it again replaces it (D-1595-REINDEX-SUPERSEDE-1).
interface Item { sourceKind: SourceKind; label: string; kind: ChunkKind; read(): string | undefined; base?: string; file?: string; doc?: true; }

// ADR-0009 §8.2: "decision" is the reserved ctx_search source; a user text with that label is renamed
// once, for every branch, so the reserved label only ever names decision rows.
function userLabel(label: string): string {
  return label === DECISION_SOURCE ? DECISION_USER_LABEL : label;
}

function kindOfPath(p: string): ChunkKind {
  return EXT_KIND[extname(p).toLowerCase()] ?? "text";
}

function kindOfType(contentType: string): ChunkKind {
  const semi = contentType.indexOf(";");
  const media = (semi < 0 ? contentType : contentType.slice(0, semi)).trim().toLowerCase();
  return TYPE_KIND[media] ?? "text";
}

// A file that is not valid UTF-8 is binary: it is skipped, not an error (impl/05 §3 step 2).
function readUtf8(absPath: string): string | undefined {
  try {
    return utf8.decode(readFileSync(absPath));
  } catch {
    return undefined;
  }
}

// isInside is false for a path that does not exist (D-M1-T3-4). A missing path whose nearest existing
// parent is inside the project is a bad argument, not an escape; anything else is OUTSIDE_ROOT, so the
// reply never tells whether a path outside the project exists.
function missingOrOutside(given: string, abs: string, root: string, hostRoots: readonly string[] | undefined): CtxError {
  let dir = abs;
  while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir);
  if (dir !== abs && allowedRootOf(root, hostRoots, dir) !== undefined) return new CtxError("INVALID_ARGS", { field: "path", action: "pass an existing file or folder" });
  return new CtxError("OUTSIDE_ROOT", { p: given, root });
}

// D-SEC-INDEX-WALK-1: the user's Read rules (Claude Code settings, the files the hook reads), deny and ask apart.
interface ReadRules { deny: string[]; ask: string[]; projectDir: string }
const READ_TOOL = "Read";
function readRulesOf(ctx: ToolContext): ReadRules {
  const projectDir = ctx.project.worktree;
  const r = ctx.agent === undefined ? null : readUserRules(ruleDirsOf(ctx.project), ctx.agent);
  return { deny: r?.deny ?? [], ask: r?.ask ?? [], projectDir };
}
/** The first rule of `rules` that covers the file, by the path as given or the path it resolves to (a symlink), or null. */
function ruleOf(rules: string[], projectDir: string, ...paths: string[]): string | null {
  if (rules.length === 0) return null;
  for (const p of paths) {
    const hit = matchesAnyDenyPattern(p, rules, { tool: READ_TOOL, projectDir });
    if (hit !== null) return hit;
  }
  return null;
}
/** A single file a Read deny rule covers: the reply is the hook's deny line, nothing is read. */
class UserDenied extends Error {}
const SKIPPED_LINE = (n: number): string => "Skipped " + n + (n === 1 ? " file" : " files") + " that your Read deny or ask rules cover; they were not read.";

// Step 2, path branch. One containment rule for files and folders: the shared isInside (#954, #1294), over the project
// and the folders the host granted this call (D-1398-HOST-ROOTS-1); a folder walk stays inside the root that holds it.
function pathItems(input: CtxIndexInput & { path: string }, project: ProjectContext, hostRoots: readonly string[] | undefined, rules: ReadRules, skipped: { n: number }): Item[] {
  const abs = resolve(project.worktree, input.path);
  const allowed = allowedRootOf(project.containmentRoot, hostRoots, abs);
  if (allowed === undefined) throw missingOrOutside(input.path, abs, project.containmentRoot, hostRoots);
  const base = relative(project.worktree, abs);
  const denied = ruleOf(rules.deny, rules.projectDir, abs);
  if (denied !== null) throw new UserDenied(USER_DENY_REASON_PREFIX + denied);
  if (statSync(abs).isDirectory()) {
    // D-SEC-INDEX-WALK-1: a file a deny or ask rule covers is never read (no prompt can be shown here).
    const all = [...rules.deny, ...rules.ask];
    const walked = walkDir(abs, allowed);
    const files = all.length === 0 ? walked : walked.filter((f) => ruleOf(all, rules.projectDir, join(abs, f.relPath), f.absPath) === null);
    skipped.n = walked.length - files.length;
    return files.map((f) => ({
      sourceKind: "path",
      label: pathLabel(join(base, f.relPath)),
      kind: kindOfPath(f.relPath),
      read: () => readUtf8(f.absPath),
      doc: true,
    }));
  }
  // #1442: a single file is stored under the given `source`, like content= (v1 parity: `source ?? resolvedPath`);
  // its path stays in the reply and the journal row.
  const file = pathLabel(base === "" ? input.path : base);
  return [{ sourceKind: "path", label: input.source ?? file, kind: kindOfPath(abs), read: () => readUtf8(abs), ...(input.source === undefined ? { doc: true as const } : { file }) }];
}

async function itemsOf(input: CtxIndexInput, ctx: ToolContext, skipped: { n: number }): Promise<{ items: Item[]; from: string; file?: string }> {
  if (input.content !== undefined) {
    const text = input.content;
    const label = input.source ?? DEFAULT_CONTENT_LABEL;
    // D-SEARCH-1: inline markdown (a heading or a fence) is chunked by heading, fences kept whole.
    const kind: ChunkKind = hasMdStructure(text) ? "md" : "text";
    return { items: [{ sourceKind: "content", label, kind, read: () => text }], from: label };
  }
  if (input.path !== undefined) {
    const items = pathItems({ ...input, path: input.path }, ctx.project, ctx.hostRoots, readRulesOf(ctx), skipped);
    return { items, from: items.length === 1 ? items[0].label : pathLabel(input.path), ...(items[0]?.file === undefined ? {} : { file: items[0].file }) };
  }
  // url: safeFetch owns proxy env and the per-hop SSRF check; its CtxError is the reply (P1, one path).
  // 00 §5.2 step 3 / Q8: the handler runs under cancel and EXEC_TIMEOUT_MS, so a server that never
  // answers ends as FETCH_FAILED, not a hung call. AbortSignal.timeout does not hold the event loop.
  const res = await safeFetch(input.url ?? "", AbortSignal.any([ctx.signal, AbortSignal.timeout(EXEC_TIMEOUT_MS)]));
  const kind = kindOfType(res.contentType);
  const text = bodyText(res.body, res.contentType, kind === "html"); // #1602: by its declared charset
  const label = res.finalUrl;
  return { items: [{ sourceKind: "url", label, kind, read: () => text, base: label, doc: true }], from: label };
}

async function handler(input: CtxIndexInput, ctx: ToolContext): Promise<ToolReply> {
  // Step 1.
  const given = INPUT_FIELDS.filter((f) => input[f] !== undefined);
  if (given.length !== 1) return { text: new CtxError("ONE_OF_INPUT", { names: INPUT_FIELDS.join(", ") }).toLine(), isError: true, sandboxBytes: 0 };
  try {
    const skipped = { n: 0 };
    const got = await itemsOf(input, ctx, skipped);
    const items = got.items.map((it) => ({ ...it, label: userLabel(it.label) }));
    const from = userLabel(got.from);
    // Steps 3-4: one sources row per text, written by ftsInsert in INDEX_WRITE_CHUNK batches.
    const db = await openDb(ctx.project, { inCall: true }); // D-1457-INPROC-DEFER-4
    let sources = 0;
    let chunks = 0;
    let bytes = 0;
    let lastId = 0;
    let unchanged = 0;
    const notes: string[] = [];
    // #1595: the earlier sources of each document, read once per kind for the whole call (a folder walk included).
    const docs = new Map<SourceKind, Map<string, DocumentSource[]>>();
    const put = (it: Item, label: string, text: string, kind: ChunkKind): { sourceId: number; chunks: number } => {
      if (it.doc !== true || it.sourceKind === "content") return storeText(db, ctx.project, ctx.sessionId, it.sourceKind, label, text, kind);
      let byLabel = docs.get(it.sourceKind);
      if (byLabel === undefined) docs.set(it.sourceKind, byLabel = documentSources(db.raw, ctx.project.worktree, it.sourceKind));
      const prior = byLabel.get(label) ?? [];
      const chunks = chunkText(text, kind);
      const last = prior[0];
      if (last !== undefined && last.session === ctx.sessionId && sameChunks(db.raw, last, chunks)) {
        touchSource(db, last.id, Date.now());
        dropSources(db, prior.slice(1).map((r) => r.id));
        byLabel.set(label, [last]);
        unchanged += 1;
        return { sourceId: last.id, chunks: chunks.length };
      }
      const stored = storeText(db, ctx.project, ctx.sessionId, it.sourceKind, label, text, kind, chunks);
      dropSources(db, prior.map((r) => r.id)); // after the new text has landed
      byLabel.set(label, [{ id: stored.sourceId, session: ctx.sessionId, bytes: Buffer.byteLength(text, "utf8"), n: chunks.length }]);
      return stored;
    };
    try {
      for (const it of items) {
        const text = it.read();
        if (text === undefined) continue;
        bytes += Buffer.byteLength(text, "utf8");
        if (it.kind === "html") {
          // D-HTML-READABLE-1: the readable text is ranked; the raw body is kept next to it as "<label> (raw)".
          let readable: ReturnType<typeof htmlToReadable> | undefined;
          try { readable = htmlToReadable(text, it.base); } catch { readable = undefined; }
          if (readable !== undefined) {
            const rawLabel = it.label + RAW_LABEL_SUFFIX;
            const seen = unchanged;
            const raw = put(it, rawLabel, text, "text");
            unchanged = seen; // the reply counts the page once, by its readable text
            notes.push("Raw HTML kept as \"" + rawLabel + "\" (" + raw.chunks + " chunk(s)); pass it as `source` to search the markup.");
            lastId = raw.sourceId;
            if (readable.words === 0 || readable.sparse) {
              if (it.doc === true && it.sourceKind !== "content") {
                const byLabel = docs.get(it.sourceKind) ?? documentSources(db.raw, ctx.project.worktree, it.sourceKind);
                dropSources(db, (byLabel.get(it.label) ?? []).map((r) => r.id)); // the page has no readable text now
                byLabel.delete(it.label);
              }
              notes.unshift("No readable text found in " + it.label + " (the page is client-rendered or empty); nothing was added to default search.");
              continue;
            }
            const stored = put(it, it.label, readable.text, "md");
            chunks += stored.chunks;
            lastId = stored.sourceId;
            sources += 1;
            continue;
          }
        }
        const stored = put(it, it.label, text, it.kind);
        chunks += stored.chunks;
        lastId = stored.sourceId;
        sources += 1;
      }
    } finally {
      closeDb(db);
    }
    // Step 6; step 5 is the server's one journal row, fed by `journal` (D-M2-2).
    // D-LABEL-HANDLE-1: one source -> the reply names its own handle first, then its label, so a label that has
    // the handle form ("s1") still gets a handle of its own. D-LABEL-HANDLE-2: a long label is stored whole and
    // shown as its byte size and a short head (indexedLabelLine). Many sources (a folder) -> the folder label.
    const head = "Indexed " + sources + " source(s), " + chunks + " chunk(s) from ";
    const first = sources === 1 && lastId > 0
      ? head + sourceHandle(lastId) + ". " + indexedLabelLine(from, lastId) + (got.file === undefined ? "" : " (file: " + got.file + ")")
      : head + shownLabel(from, null) + ".";
    if (unchanged > 0) notes.unshift(sources === 1 && lastId > 0 ? "Unchanged since " + sourceHandle(lastId) + "; nothing new stored." : unchanged + " source(s) unchanged since the last index; nothing new stored for them.");
    if (skipped.n > 0) notes.push(SKIPPED_LINE(skipped.n));
    const line = [first, ...notes].join("\n");
    return {
      text: capBytes(line, OUTPUT_CAP).text,
      isError: false,
      sandboxBytes: bytes,
      journal: { kind: "index", key: from, path: got.file ?? from, exit_code: null },
    };
  } catch (err) {
    if (err instanceof UserDenied) return { text: err.message, isError: true, sandboxBytes: 0 };
    if (err instanceof CtxError) return { text: err.toLine(), isError: true, sandboxBytes: 0, ...(err.code === "OUTSIDE_ROOT" ? { outsideRoot: true as const } : {}) };
    throw err;
  }
}

export const ctxIndex = {
  name: "ctx_index",
  schema: ctxIndexSchema,
  readOnly: false,
  alwaysLoad: false,
  handler,
} as const;
