import { FAQ_KB, type FaqKbEntry } from "@/lib/faq-chat/kb";
import { normalizeFaqQuestion, tokenizeFaqQuestion } from "@/lib/faq-chat/normalize";

/** Minimum score (0–1) to return a curated answer verbatim without LLM. */
export const FAQ_MATCH_CONFIDENCE = 0.42;

/** Minimum top-entry score before an LLM call is worth making. */
export const FAQ_LLM_CONTEXT_MIN = 0.16;

export type FaqScoredEntry = {
  entry: FaqKbEntry;
  score: number;
};

/** Expand fee / percent phrasing so "one percent" ≈ "1%". */
function expandTokens(tokens: string[]): Set<string> {
  const out = new Set(tokens);
  const joined = tokens.join(" ");
  if (out.has("1%") || out.has("1") || joined.includes("one percent") || out.has("percent")) {
    out.add("1%");
    out.add("fee");
  }
  if (joined.includes("one percent")) {
    out.add("one");
    out.add("percent");
  }
  return out;
}

function tagHits(tokenSet: Set<string>, joined: string, tags: string[]): number {
  let hits = 0;
  for (const tag of tags) {
    const tagNorm = normalizeFaqQuestion(tag);
    if (!tagNorm) continue;
    if (tagNorm.includes(" ")) {
      if (joined.includes(tagNorm)) hits += 1;
    } else if (tokenSet.has(tagNorm)) {
      hits += 1;
    }
  }
  return hits;
}

export function scoreFaqEntries(question: string): FaqScoredEntry[] {
  const normalized = normalizeFaqQuestion(question);
  const rawTokens = tokenizeFaqQuestion(normalized);
  if (!rawTokens.length) return [];
  const tokenSet = expandTokens(rawTokens);
  const tokens = [...tokenSet];
  const joined = tokens.join(" ");

  const scored: FaqScoredEntry[] = FAQ_KB.map((entry) => {
    const qNorm = normalizeFaqQuestion(entry.question);
    const qTokens = expandTokens(tokenizeFaqQuestion(qNorm));
    let overlap = 0;
    for (const t of tokens) {
      if (qTokens.has(t)) overlap += 1;
    }
    const questionOverlap = overlap / Math.max(rawTokens.length, 1);
    const tags = tagHits(tokenSet, joined, entry.tags);
    // Cap denominator so a long tag list doesn't crush a few strong hits
    const tagScore = tags / Math.max(Math.min(entry.tags.length, 8), 1);
    const exact =
      normalized === qNorm || qNorm.includes(normalized) || normalized.includes(qNorm) ? 0.35 : 0;
    // Strong multi-tag topical signal (e.g. fee + 1% + seller)
    const topical = tags >= 3 ? 0.2 : tags >= 2 ? 0.1 : 0;
    const score = Math.min(1, questionOverlap * 0.5 + tagScore * 0.4 + exact + topical);
    return { entry, score };
  });

  return scored.sort((a, b) => b.score - a.score);
}

export function topFaqContext(question: string, limit = 4): FaqScoredEntry[] {
  return scoreFaqEntries(question).slice(0, limit).filter((row) => row.score > 0.08);
}

export function confidentFaqMatch(question: string): FaqKbEntry | null {
  const [best] = scoreFaqEntries(question);
  if (!best || best.score < FAQ_MATCH_CONFIDENCE) return null;
  return best.entry;
}
