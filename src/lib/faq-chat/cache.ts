import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/admin";

export type FaqCacheLeg = "kb_match" | "llm" | "fallback";

export type FaqCacheRow = {
  answer: string;
  leg: FaqCacheLeg;
};

const memoryCache = new Map<string, FaqCacheRow>();

/** Optional tables (migration 0021) — cast until types are regenerated. */
function faqDb() {
  return createServiceRoleClient() as unknown as {
    from: (table: string) => {
      select: (cols: string) => {
        eq: (col: string, val: string) => {
          maybeSingle: () => Promise<{
            data: { answer: string; leg: string } | null;
            error: { message: string } | null;
          }>;
        };
      };
      upsert: (
        row: Record<string, unknown>,
        opts: { onConflict: string },
      ) => Promise<{ error: { message: string } | null }>;
    };
  };
}

export async function readFaqCache(questionHash: string): Promise<FaqCacheRow | null> {
  const mem = memoryCache.get(questionHash);
  if (mem) return mem;
  try {
    const { data, error } = await faqDb()
      .from("faq_chat_cache")
      .select("answer,leg")
      .eq("question_hash", questionHash)
      .maybeSingle();
    if (error || !data) return null;
    const row: FaqCacheRow = {
      answer: data.answer,
      leg: data.leg as FaqCacheLeg,
    };
    memoryCache.set(questionHash, row);
    return row;
  } catch {
    return null;
  }
}

export async function writeFaqCache(input: {
  questionHash: string;
  questionNormalized: string;
  answer: string;
  leg: FaqCacheLeg;
}): Promise<void> {
  const row: FaqCacheRow = { answer: input.answer, leg: input.leg };
  memoryCache.set(input.questionHash, row);
  try {
    await faqDb().from("faq_chat_cache").upsert(
      {
        question_hash: input.questionHash,
        question_normalized: input.questionNormalized,
        answer: input.answer,
        leg: input.leg,
      },
      { onConflict: "question_hash" },
    );
  } catch {
    /* degrade — memory still holds it for this process */
  }
}
