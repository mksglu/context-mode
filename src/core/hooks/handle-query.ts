// D-HA-GEMINI-HINT-1: the query of the replace handle line. A bare command (`cat logs/app.log`) shares no word with
// the output, so the handle call listed the first chunks by position (D-HL-H9-1) and missed the line the user asked
// for. The second query is the words of the last user prompt that the output holds, fewest occurrences
// first, at most HANDLE_PROMPT_WORDS. No prompt or no shared word -> "" (the handle line is unchanged).
// #1667: a prompt word ctx_search ranks by: no stopword (search drops them, D-SEARCH-2) and two or more code points
// (a one-character prefix term matches almost every line), so the hint never reads "an configurations it" or "3 4 5".
import { HANDLE_PROMPT_WORDS } from "../contracts/constants.ts";
import { STOPWORDS, wordTokens } from "../store/words.ts";

/** The prompt words a ctx_search query ranks by (#1667). */
function rankWords(prompt: string): Set<string> {
  const out = new Set<string>();
  for (const w of wordTokens(prompt.toLowerCase())) if ([...w].length > 1 && !STOPWORDS.has(w)) out.add(w);
  return out;
}

export function askedWords(intent: string, prompt: string, text: string): string {
  const want = rankWords(prompt);
  for (const w of wordTokens(intent.toLowerCase())) want.delete(w);
  if (want.size === 0) return "";
  const counts = new Map<string, number>();
  for (const w of wordTokens(text.toLowerCase())) {
    if (want.has(w)) counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  const picked = [...counts.entries()]
    .sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, HANDLE_PROMPT_WORDS)
    .map((e) => e[0]);
  return picked.join(" ");
}
