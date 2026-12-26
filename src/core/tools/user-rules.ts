// D-SEC-TOOL-RULES-1 (M1): ctx_execute, ctx_batch and ctx_index apply the user's deny and ask rules themselves, with the
// matcher the hook uses (userDenyHit). The hook is one gate; a host that runs no hook, or a hook that failed (its fallback
// lets the own tools through), reached a denied command. An ask rule needs the hook's prompt for this very call (a grant by
// the host's call id, ask-grant.ts). Under CONTEXT_MODE_REQUIRE_SECURITY=1, rules that cannot be read refuse the call.
import { POLICY_UNREADABLE_LINE, REQUIRE_SECURITY_ENV, USER_ASK_REASON_PREFIX, USER_ASK_REFUSED_SUFFIX, USER_DENY_REASON_PREFIX, prefixToolNames } from "../contracts/constants.ts";
import { resolve } from "node:path";
import type { DbHandle, ToolContext, ToolReply } from "../contracts/types.ts";
import { pathSources, RAW_LABEL_SUFFIX, readMaxSourceId } from "../store/fts.ts";
import { takeAskGrant } from "../policy/ask-grant.ts";
import { userDenyHit } from "../policy/decide.ts";
import { hasRuleFor, readUserRules, ruleDirsOf, storedRuleScan, type UserRules } from "../policy/user-deny.ts";

const FLAG_ON = "1";

export type OwnTool = "ctx_execute" | "ctx_batch" | "ctx_index";

/** The rules for this call: the user's rules, `[]` when there are none to read, or the refusal when they must be and cannot. */
export function toolRules(ctx: ToolContext, env: NodeJS.ProcessEnv = process.env): UserRules | ToolReply {
  if (ctx.agent === undefined) return { deny: [], ask: [] };
  const r = readUserRules(ruleDirsOf(ctx.project), ctx.agent, env);
  if ((r !== null && r.closed === true) || (r === null && env[REQUIRE_SECURITY_ENV] === FLAG_ON)) return refuse(prefixToolNames(POLICY_UNREADABLE_LINE, ""));
  return r ?? { deny: [], ask: [] }; // without the flag, no file that parses: as the hook, no rules (E2)
}

export function isRefusal(r: UserRules | ToolReply): r is ToolReply {
  return "isError" in r;
}

/** The refusal of this call by the user's rules, or null when it may run. The hook's own text for a deny. */
export function ruleRefusal(tool: OwnTool, input: Record<string, unknown>, ctx: ToolContext, rules: UserRules): ToolReply | null {
  const root = ctx.project;
  const hit = userDenyHit(tool, input, root.worktree, rules.deny, root);
  if (hit !== null) return refuse(USER_DENY_REASON_PREFIX + hit);
  const ask = userDenyHit(tool, input, root.worktree, rules.ask, root);
  if (ask !== null && !takeAskGrant(root.projectDir, ctx.callId, tool)) return refuse(USER_ASK_REASON_PREFIX + ask + USER_ASK_REFUSED_SUFFIX);
  return null;
}

/** toolRules then ruleRefusal: the one call a handler makes before it runs or reads anything. */
export function checkCall(tool: OwnTool, input: Record<string, unknown>, ctx: ToolContext): ToolReply | null {
  const rules = toolRules(ctx);
  return isRefusal(rules) ? rules : ruleRefusal(tool, input, ctx, rules);
}

function refuse(text: string): ToolReply {
  return { text, isError: true, sandboxBytes: 0 };
}

const READ_TOOL = "Read";

/** A stored source a Read deny rule covers now: the rule, and the label a search may name it by. */
export interface HiddenSource { rule: string; label: string }

/**
 * D-SEC-SEARCH-RULES-1 (L5): the stored path sources (ctx_index path or folder) that a Read deny rule covers now, by id, or
 * null when there are none. A file indexed before the rule was written stays in the store but is left out of every
 * ctx_search and ctx_resume reply. D-SEC-SEARCH-LINK-1: the label is read as the path it was indexed by (relative to its
 * worktree) through storedRuleScan, by the names readRuleHit (the S0 check of ctx_index(path) and Read) reads: the
 * path as written, each link hop, its real path, and a dangling link's target. So a file indexed by a link name
 * (alias.txt -> .env) is covered by a rule on its target, rows an older build stored too. The answer is kept per store and
 * rule set, and a later call checks only the sources stored since (ids grow): a call with no Read deny rule pays the
 * settings read only, and a covered source stays covered while the rules hold.
 */
export function hiddenSources(db: DbHandle, ctx: ToolContext, env: NodeJS.ProcessEnv = process.env): ReadonlyMap<number, HiddenSource> | null {
  if (ctx.agent === undefined) return null;
  const dirs = ruleDirsOf(ctx.project);
  const r = readUserRules(dirs, ctx.agent, env);
  if (r === null || !hasRuleFor(r.deny, READ_TOOL)) return null;
  const key = [...r.deny, "", ...dirs].join("\n");
  let seen = checked.get(ctx.project.dbPath);
  // A store made again (its file removed) numbers its sources from 1: what was checked no longer holds.
  if (seen === undefined || seen.key !== key || readMaxSourceId(db) < seen.upTo) {
    seen = { key, upTo: 0, hidden: new Map() };
    checked.set(ctx.project.dbPath, seen);
  }
  const scan = storedRuleScan(r.deny); // D-SEC-SEARCH-LINK-1: one subject and folder real path per scan
  for (const s of pathSources(db, seen.upTo)) {
    const path = s.label.endsWith(RAW_LABEL_SUFFIX) ? s.label.slice(0, s.label.length - RAW_LABEL_SUFFIX.length) : s.label;
    const rule = scan === null ? null : scan(resolve(s.worktree, path), [s.worktree, ...dirs], s.worktree);
    if (rule !== null) seen.hidden.set(s.id, { rule, label: s.label });
    seen.upTo = s.id;
  }
  return seen.hidden.size === 0 ? null : seen.hidden;
}

// Per store (db path): the rule set the hidden ids were found with, and the last source id checked.
const checked = new Map<string, { key: string; upTo: number; hidden: Map<number, HiddenSource> }>();
