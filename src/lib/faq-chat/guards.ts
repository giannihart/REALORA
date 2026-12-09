import "server-only";
import { createHash } from "node:crypto";
import { createServiceRoleClient } from "@/lib/supabase/admin";

/** Hard daily ceiling on faq-chat LLM spend (USD). Match/cache still work at cap. */
export const FAQ_CHAT_DAILY_BUDGET_USD = Number(
  process.env.FAQ_CHAT_DAILY_BUDGET_USD?.trim() || "5",
);

export const FAQ_CHAT_RATE_PER_MINUTE = 5;
export const FAQ_CHAT_RATE_PER_HOUR = 30;
export const FAQ_CHAT_MIN_FORM_AGE_MS = 800;

const memoryMinute = new Map<string, { start: number; count: number }>();
const memoryHour = new Map<string, { start: number; count: number }>();

export function faqChatLlmEnabled(): boolean {
  if (process.env.FAQ_CHAT_FORCE_BUDGET_CAP === "1") return false;
  const flag = process.env.FAQ_CHAT_LLM_ENABLED?.trim().toLowerCase();
  if (flag === "0" || flag === "false" || flag === "off") return false;
  return true;
}

export function hashFaqClientIp(ip: string): string {
  return createHash("sha256").update(`faq-ip:${ip}`).digest("hex").slice(0, 32);
}

function minuteBucket(now = Date.now()): number {
  return Math.floor(now / 60_000) * 60_000;
}

function hourBucket(now = Date.now()): number {
  return Math.floor(now / 3_600_000) * 3_600_000;
}

function bumpMemory(
  map: Map<string, { start: number; count: number }>,
  key: string,
  start: number,
  limit: number,
): boolean {
  const row = map.get(key);
  if (!row || row.start !== start) {
    map.set(key, { start, count: 1 });
    return true;
  }
  if (row.count >= limit) return false;
  row.count += 1;
  return true;
}

/** Optional table (migration 0021) — cast until types are regenerated. */
function rateDb() {
  return createServiceRoleClient() as unknown as {
    from: (table: string) => {
      select: (cols: string) => {
        eq: (col: string, val: string) => {
          eq: (col: string, val: string) => {
            eq: (col: string, val: string) => {
              maybeSingle: () => Promise<{
                data: { hit_count: number } | null;
                error: { message: string } | null;
              }>;
            };
          };
        };
      };
      insert: (row: Record<string, unknown>) => Promise<{ error: { message: string } | null }>;
      update: (row: Record<string, unknown>) => {
        eq: (col: string, val: string) => {
          eq: (col: string, val: string) => {
            eq: (
              col: string,
              val: string,
            ) => Promise<{ error: { message: string } | null }>;
          };
        };
      };
    };
  };
}

async function bumpDbRate(
  ipHash: string,
  kind: "minute" | "hour",
  windowStartIso: string,
  limit: number,
): Promise<boolean | null> {
  try {
    const admin = rateDb();
    const { data: existing, error } = await admin
      .from("faq_chat_rate")
      .select("hit_count")
      .eq("ip_hash", ipHash)
      .eq("window_kind", kind)
      .eq("window_start", windowStartIso)
      .maybeSingle();
    if (error) {
      // Table missing or RLS — degrade to memory only.
      return null;
    }
    const count = existing?.hit_count ?? 0;
    if (count >= limit) return false;
    if (!existing) {
      const { error: insErr } = await admin.from("faq_chat_rate").insert({
        ip_hash: ipHash,
        window_kind: kind,
        window_start: windowStartIso,
        hit_count: 1,
      });
      if (insErr) return null;
      return true;
    }
    const { error: updErr } = await admin
      .from("faq_chat_rate")
      .update({ hit_count: count + 1 })
      .eq("ip_hash", ipHash)
      .eq("window_kind", kind)
      .eq("window_start", windowStartIso);
    if (updErr) return null;
    return true;
  } catch {
    return null;
  }
}

/** Returns false when the IP is over limit. Always safe — never throws. */
export async function allowFaqChatRequest(ip: string): Promise<boolean> {
  const ipHash = hashFaqClientIp(ip || "unknown");
  const now = Date.now();
  const minuteStart = minuteBucket(now);
  const hourStart = hourBucket(now);

  const dbMinute = await bumpDbRate(
    ipHash,
    "minute",
    new Date(minuteStart).toISOString(),
    FAQ_CHAT_RATE_PER_MINUTE,
  );
  const dbHour = await bumpDbRate(
    ipHash,
    "hour",
    new Date(hourStart).toISOString(),
    FAQ_CHAT_RATE_PER_HOUR,
  );

  if (dbMinute === false || dbHour === false) return false;

  if (dbMinute === null || dbHour === null) {
    const okMinute = bumpMemory(
      memoryMinute,
      ipHash,
      minuteStart,
      FAQ_CHAT_RATE_PER_MINUTE,
    );
    const okHour = bumpMemory(memoryHour, ipHash, hourStart, FAQ_CHAT_RATE_PER_HOUR);
    return okMinute && okHour;
  }
  return true;
}

/**
 * Sum today's faq-chat model.call cost from events (+ in-memory log).
 * Missing table / query failure → treat as $0 so match path keeps working.
 */
export async function faqChatSpendTodayUsd(): Promise<number> {
  if (process.env.FAQ_CHAT_FORCE_BUDGET_CAP === "1") {
    return FAQ_CHAT_DAILY_BUDGET_USD + 0.01;
  }
  let total = 0;
  try {
    const { peekModelCallLog } = await import("@/lib/services/model-instrumentation");
    const start = new Date();
    start.setUTCHours(0, 0, 0, 0);
    const startIso = start.toISOString();
    for (const row of peekModelCallLog()) {
      if (row.capability !== "faq-chat") continue;
      if (row.at < startIso) continue;
      total += Number(row.costUsd) || 0;
    }
  } catch {
    /* ignore */
  }
  try {
    const admin = createServiceRoleClient();
    const start = new Date();
    start.setUTCHours(0, 0, 0, 0);
    const { data, error } = await admin
      .from("events")
      .select("payload,created_at")
      .eq("type", "model.call")
      .gte("created_at", start.toISOString())
      .limit(500);
    if (error || !data) return total;
    for (const row of data) {
      const payload =
        row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
          ? (row.payload as Record<string, unknown>)
          : {};
      if (payload.capability !== "faq-chat") continue;
      // Prefer ledger rows; avoid double-count with in-memory by using events as source of truth when present
      total += Number(payload.costUsd) || 0;
    }
    // Events already include persisted calls; in-memory may duplicate. Use max of the two
    // by resetting to events-only when events returned rows.
    if (data.length) {
      let eventsOnly = 0;
      for (const row of data) {
        const payload =
          row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
            ? (row.payload as Record<string, unknown>)
            : {};
        if (payload.capability !== "faq-chat") continue;
        eventsOnly += Number(payload.costUsd) || 0;
      }
      return eventsOnly;
    }
  } catch {
    /* degrade */
  }
  return total;
}

export async function faqChatBudgetAllowsLlm(): Promise<boolean> {
  if (!faqChatLlmEnabled()) return false;
  const spent = await faqChatSpendTodayUsd();
  return spent < FAQ_CHAT_DAILY_BUDGET_USD;
}

export function validateFaqBotFriction(input: {
  honeypot?: string | null;
  formStartedAt?: number | null;
}): { ok: true } | { ok: false; reason: "bot" } {
  if (input.honeypot && String(input.honeypot).trim()) {
    return { ok: false, reason: "bot" };
  }
  const started = input.formStartedAt;
  if (typeof started === "number" && Number.isFinite(started)) {
    const age = Date.now() - started;
    if (age >= 0 && age < FAQ_CHAT_MIN_FORM_AGE_MS) {
      return { ok: false, reason: "bot" };
    }
  }
  return { ok: true };
}
