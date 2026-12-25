// D-SEC-TOOL-RULES-1 (M1): ctx_execute, ctx_batch and ctx_index apply the user's deny and ask rules themselves, with the
// matcher the hook uses (userDenyHit). The hook is one gate; a host that runs no hook, or a hook that failed (its fallback
// lets the own tools through), reached a denied command. An ask rule needs the hook's prompt for this very call (a grant by
// the host's call id, ask-grant.ts). Under CONTEXT_MODE_REQUIRE_SECURITY=1, rules that cannot be read refuse the call.
import { POLICY_UNREADABLE_LINE, REQUIRE_SECURITY_ENV, USER_ASK_REASON_PREFIX, USER_ASK_REFUSED_SUFFIX, USER_DENY_REASON_PREFIX, prefixToolNames } from "../contracts/constants.ts";
import type { ToolContext, ToolReply } from "../contracts/types.ts";
import { takeAskGrant } from "../policy/ask-grant.ts";
import { userDenyHit } from "../policy/decide.ts";
import { readUserRules, ruleDirsOf, type UserRules } from "../policy/user-deny.ts";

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
