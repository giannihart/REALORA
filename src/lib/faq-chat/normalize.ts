import { createHash } from "node:crypto";

export const FAQ_QUESTION_MAX_CHARS = 300;

/** Lowercase, strip punctuation, collapse whitespace. */
export function normalizeFaqQuestion(raw: string): string {
  return raw
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s%+]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function hashFaqQuestion(normalized: string): string {
  return createHash("sha256").update(normalized).digest("hex");
}

/** High-frequency words that must not drive KB scoring alone. */
const FAQ_STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "can",
  "do",
  "does",
  "for",
  "from",
  "get",
  "how",
  "i",
  "if",
  "in",
  "is",
  "it",
  "me",
  "my",
  "of",
  "on",
  "or",
  "our",
  "still",
  "than",
  "that",
  "the",
  "their",
  "this",
  "to",
  "we",
  "what",
  "when",
  "where",
  "which",
  "who",
  "will",
  "with",
  "you",
  "your",
]);

export function tokenizeFaqQuestion(normalized: string): string[] {
  return normalized
    .split(" ")
    .filter((t) => t.length >= 2 && !FAQ_STOPWORDS.has(t));
}
