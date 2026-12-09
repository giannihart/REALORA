import "server-only";
import { createHash } from "node:crypto";

export type ModelProvider = "claude" | "ergo";

export type ModelCapability =
  | "extract"
  | "draft"
  | "summarize"
  | "reason-long-context"
  | "faq-chat";

export type ModelCallRecord = {
  type: "model.call";
  capability: ModelCapability;
  provider: ModelProvider;
  modelId: string;
  promptVersion: string;
  inputHash: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  costUsd: number;
  latencyMs: number;
  ok: boolean;
  error?: string;
  meta?: Record<string, unknown>;
  at: string;
};

const MAX_LOG = 200;
const callLog: ModelCallRecord[] = [];

export function hashPromptInput(parts: string[]): string {
  return createHash("sha256").update(parts.join("\n---\n")).digest("hex");
}

/** Claude Sonnet list pricing (approx) for instrumentation when used via router. */
export function claudeCostUsd(inputTokens: number, outputTokens: number): number {
  return (inputTokens / 1_000_000) * 3 + (outputTokens / 1_000_000) * 15;
}

/** Claude Haiku-class list pricing (approx) for faq-chat. */
export function claudeHaikuCostUsd(inputTokens: number, outputTokens: number): number {
  return (inputTokens / 1_000_000) * 1 + (outputTokens / 1_000_000) * 5;
}

export function claudeCostUsdForModel(
  modelId: string,
  inputTokens: number,
  outputTokens: number,
): number {
  if (/haiku/i.test(modelId)) return claudeHaikuCostUsd(inputTokens, outputTokens);
  return claudeCostUsd(inputTokens, outputTokens);
}

/** Bedrock Ergo 1.0: $1/M input, $3/M output, $0.03/M cached input. */
export function ergoCostUsd(
  inputTokens: number,
  outputTokens: number,
  cachedInputTokens = 0,
): number {
  return (
    (inputTokens / 1_000_000) * 1 +
    (outputTokens / 1_000_000) * 3 +
    (cachedInputTokens / 1_000_000) * 0.03
  );
}

export function peekModelCallLog(): readonly ModelCallRecord[] {
  return callLog;
}

export function drainModelCallLog(): ModelCallRecord[] {
  return callLog.splice(0, callLog.length);
}

export function clearModelCallLog(): void {
  callLog.length = 0;
}

/**
 * Records a model call into the in-memory instrumentation log and best-effort
 * into the append-only `events` table (same shape: type + payload). Skips
 * notification dispatch — these are server telemetry, not deal activity.
 */
export async function recordModelCall(
  partial: Omit<ModelCallRecord, "type" | "at"> & { at?: string },
): Promise<ModelCallRecord> {
  const record: ModelCallRecord = {
    ...partial,
    type: "model.call",
    at: partial.at ?? new Date().toISOString(),
  };
  callLog.push(record);
  if (callLog.length > MAX_LOG) callLog.splice(0, callLog.length - MAX_LOG);

  try {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return record;
    const { createServiceRoleClient } = await import("@/lib/supabase/admin");
    const admin = createServiceRoleClient();
    await admin.from("events").insert({
      deal_id: null,
      actor_id: null,
      type: "model.call",
      payload: JSON.parse(JSON.stringify(record)) as import("@/lib/database.types").Json,
    });
  } catch {
    // Telemetry must never break the caller.
  }
  return record;
}
