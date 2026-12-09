import "server-only";
import {
  claudeCostUsdForModel,
  ergoCostUsd,
  hashPromptInput,
  recordModelCall,
  type ModelCapability,
  type ModelProvider,
} from "@/lib/services/model-instrumentation";
import {
  ERGO_MODEL_ID,
  ergoAvailable,
  ergoConverse,
} from "@/lib/services/ergo-bedrock";

export type { ModelCapability, ModelProvider };

/** Default Claude model. Override with CLAUDE_MODEL_ID (same pattern as MODEL_ROUTER_*). */
export const DEFAULT_CLAUDE_MODEL_ID = "claude-sonnet-5-5";

/** Cheapest Haiku-class tier for public FAQ chat only. Agents keep CLAUDE_MODEL_ID. */
export const DEFAULT_FAQ_CHAT_MODEL_ID = "claude-haiku-4-5";

/** Resolved Claude model id for every Anthropic call site. */
export function resolveClaudeModelId(): string {
  const override = process.env.CLAUDE_MODEL_ID?.trim();
  return override || DEFAULT_CLAUDE_MODEL_ID;
}

/** FAQ surface pins its own cheap model — does not change agent routes. */
export function resolveFaqChatModelId(): string {
  const override = process.env.FAQ_CHAT_MODEL_ID?.trim();
  return override || DEFAULT_FAQ_CHAT_MODEL_ID;
}

const DEFAULT_PROVIDER: Record<ModelCapability, ModelProvider> = {
  extract: "claude",
  draft: "claude",
  summarize: "claude",
  "reason-long-context": "ergo",
  "faq-chat": "claude",
};

function envKeyFor(capability: ModelCapability): string {
  return `MODEL_ROUTER_${capability.replace(/-/g, "_").toUpperCase()}`;
}

/** Resolve provider for a capability. Env override: MODEL_ROUTER_<CAPABILITY>=ergo|claude. */
export function resolveProvider(
  capability: ModelCapability,
  forceProvider?: ModelProvider,
): ModelProvider {
  if (forceProvider) return forceProvider;
  const raw = process.env[envKeyFor(capability)]?.trim().toLowerCase();
  if (raw === "ergo" || raw === "claude") return raw;
  return DEFAULT_PROVIDER[capability];
}

export type CompleteRequest = {
  capability: ModelCapability;
  system?: string;
  user: string;
  maxTokens?: number;
  promptVersion: string;
  /** Force a provider (e.g. shadow Ergo) regardless of routing defaults. */
  forceProvider?: ModelProvider;
  /** Pin a Claude model id for this call only (faq-chat uses Haiku). */
  modelId?: string;
  meta?: Record<string, unknown>;
};

export type CompleteResult = {
  text: string;
  provider: ModelProvider;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  costUsd: number;
  latencyMs: number;
  promptVersion: string;
  inputHash: string;
};

type RawComplete = Omit<
  CompleteResult,
  "provider" | "costUsd" | "promptVersion" | "inputHash"
>;

async function completeWithClaude(req: CompleteRequest): Promise<RawComplete> {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) {
    throw new Error("ANTHROPIC_API_KEY is not set.");
  }
  const Anthropic = (await import("@anthropic-ai/sdk")).default;
  const client = new Anthropic({ apiKey: key });
  const modelId =
    req.modelId?.trim() ||
    (req.capability === "faq-chat" ? resolveFaqChatModelId() : resolveClaudeModelId());
  const started = Date.now();
  const message = await client.messages.create({
    model: modelId,
    max_tokens: req.maxTokens ?? 2000,
    system: req.system,
    messages: [{ role: "user", content: req.user }],
  });
  const latencyMs = Date.now() - started;
  const block = message.content.find((c) => c.type === "text");
  const text = block && "text" in block ? block.text : "";
  return {
    text,
    modelId,
    inputTokens: message.usage?.input_tokens ?? 0,
    outputTokens: message.usage?.output_tokens ?? 0,
    cachedInputTokens: 0,
    latencyMs,
  };
}

async function completeWithErgo(req: CompleteRequest): Promise<RawComplete> {
  if (!ergoAvailable()) {
    throw new Error(
      "Ergo is unavailable until AWS_REGION, AWS_ACCESS_KEY_ID, and AWS_SECRET_ACCESS_KEY are set.",
    );
  }
  const result = await ergoConverse({
    system: req.system,
    userText: req.user,
    maxTokens: req.maxTokens,
  });
  return {
    text: result.text,
    modelId: result.modelId || ERGO_MODEL_ID,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    cachedInputTokens: result.cachedInputTokens,
    latencyMs: result.latencyMs,
  };
}

/**
 * Capability-keyed completion. Callers ask for extract | draft | summarize |
 * reason-long-context; the router picks claude or ergo from server env.
 */
export async function completeCapability(
  req: CompleteRequest,
): Promise<CompleteResult> {
  const provider = resolveProvider(req.capability, req.forceProvider);
  const inputHash = hashPromptInput([
    req.promptVersion,
    req.system ?? "",
    req.user,
  ]);

  try {
    const completed =
      provider === "ergo"
        ? await completeWithErgo(req)
        : await completeWithClaude(req);

    const costUsd =
      provider === "ergo"
        ? ergoCostUsd(
            completed.inputTokens,
            completed.outputTokens,
            completed.cachedInputTokens,
          )
        : claudeCostUsdForModel(
            completed.modelId,
            completed.inputTokens,
            completed.outputTokens,
          );

    const result: CompleteResult = {
      ...completed,
      provider,
      costUsd,
      promptVersion: req.promptVersion,
      inputHash,
    };

    await recordModelCall({
      capability: req.capability,
      provider,
      modelId: result.modelId,
      promptVersion: req.promptVersion,
      inputHash,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      cachedInputTokens: result.cachedInputTokens,
      costUsd: result.costUsd,
      latencyMs: result.latencyMs,
      ok: true,
      meta: req.meta,
    });

    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await recordModelCall({
      capability: req.capability,
      provider,
      modelId:
        provider === "ergo"
          ? ERGO_MODEL_ID
          : req.modelId?.trim() ||
            (req.capability === "faq-chat"
              ? resolveFaqChatModelId()
              : resolveClaudeModelId()),
      promptVersion: req.promptVersion,
      inputHash,
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      costUsd: 0,
      latencyMs: 0,
      ok: false,
      error: message,
      meta: req.meta,
    });
    throw err;
  }
}
