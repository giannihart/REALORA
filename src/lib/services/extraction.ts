import "server-only";
import type { ContractExtraction } from "@/lib/services/extraction-types";
import {
  EXTRACTION_PROMPT_VERSION,
  SCHEMA_INSTRUCTIONS,
  extractionUserPrompt,
  fieldConfidenceMap,
  parseExtractionJson,
} from "@/lib/services/extraction-core";
import { ergoAvailable } from "@/lib/services/ergo-bedrock";
import {
  claudeCostUsd,
  hashPromptInput,
  peekModelCallLog,
  recordModelCall,
} from "@/lib/services/model-instrumentation";
import {
  completeCapability,
  resolveClaudeModelId,
} from "@/lib/services/model-router";

export {
  EXTRACTION_PROMPT_VERSION,
  SCHEMA_INSTRUCTIONS,
  fieldConfidenceMap,
  normalizeExtraction,
  parseExtractionJson,
} from "@/lib/services/extraction-core";

export function extractionAvailable(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

export async function extractPdfText(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    useSystemFonts: true,
  });
  const doc = await task.promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const line = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .filter(Boolean)
      .join(" ");
    pages.push(line);
  }
  return pages.join("\n\n");
}

/**
 * Claude-backed extraction. Call shape matches the pre-router Anthropic path
 * (model, max_tokens, system, user content) so fixture behavior stays stable
 * when ERGO_EXTRACTION_SHADOW is off.
 */
async function extractWithClaude(text: string): Promise<ContractExtraction> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) {
    throw new Error("ANTHROPIC_API_KEY is not set.");
  }
  const user = extractionUserPrompt(text);
  const inputHash = hashPromptInput([
    EXTRACTION_PROMPT_VERSION,
    SCHEMA_INSTRUCTIONS,
    user,
  ]);
  const Anthropic = (await import("@anthropic-ai/sdk")).default;
  const client = new Anthropic({ apiKey: key });
  const modelId = resolveClaudeModelId();
  const started = Date.now();
  const message = await client.messages.create({
    model: modelId,
    max_tokens: 2000,
    system: SCHEMA_INSTRUCTIONS,
    messages: [
      {
        role: "user",
        content: user,
      },
    ],
  });
  const latencyMs = Date.now() - started;
  const block = message.content.find((c) => c.type === "text");
  const raw = block && "text" in block ? block.text : "";
  const inputTokens = message.usage?.input_tokens ?? 0;
  const outputTokens = message.usage?.output_tokens ?? 0;
  await recordModelCall({
    capability: "extract",
    provider: "claude",
    modelId,
    promptVersion: EXTRACTION_PROMPT_VERSION,
    inputHash,
    inputTokens,
    outputTokens,
    cachedInputTokens: 0,
    costUsd: claudeCostUsd(inputTokens, outputTokens),
    latencyMs,
    ok: true,
    meta: { role: "live" },
  });
  return parseExtractionJson(raw);
}

async function extractWithErgo(text: string): Promise<{
  extraction: ContractExtraction;
  costUsd: number;
  latencyMs: number;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  inputHash: string;
}> {
  const user = extractionUserPrompt(text);
  const completed = await completeCapability({
    capability: "extract",
    forceProvider: "ergo",
    system: SCHEMA_INSTRUCTIONS,
    user,
    maxTokens: 2000,
    promptVersion: EXTRACTION_PROMPT_VERSION,
    meta: { role: "shadow" },
  });
  return {
    extraction: parseExtractionJson(completed.text),
    costUsd: completed.costUsd,
    latencyMs: completed.latencyMs,
    modelId: completed.modelId,
    inputTokens: completed.inputTokens,
    outputTokens: completed.outputTokens,
    cachedInputTokens: completed.cachedInputTokens,
    inputHash: completed.inputHash,
  };
}

async function runErgoShadow(
  text: string,
  live: ContractExtraction,
): Promise<void> {
  if (!ergoAvailable()) {
    await recordModelCall({
      capability: "extract",
      provider: "ergo",
      modelId: "amazon.ergo-1.0",
      promptVersion: EXTRACTION_PROMPT_VERSION,
      inputHash: hashPromptInput([EXTRACTION_PROMPT_VERSION, text.slice(0, 64)]),
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      costUsd: 0,
      latencyMs: 0,
      ok: false,
      error: "ergo_unavailable",
      meta: {
        role: "shadow",
        live,
        shadow: null,
        fieldConfidence: null,
      },
    });
    return;
  }

  try {
    const shadow = await extractWithErgo(text);
    const confidence = fieldConfidenceMap(shadow.extraction, live);
    await recordModelCall({
      capability: "extract",
      provider: "ergo",
      modelId: shadow.modelId,
      promptVersion: EXTRACTION_PROMPT_VERSION,
      inputHash: shadow.inputHash,
      inputTokens: shadow.inputTokens,
      outputTokens: shadow.outputTokens,
      cachedInputTokens: shadow.cachedInputTokens,
      costUsd: shadow.costUsd,
      latencyMs: shadow.latencyMs,
      ok: true,
      meta: {
        role: "shadow-summary",
        live,
        shadow: shadow.extraction,
        fieldConfidence: confidence,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await recordModelCall({
      capability: "extract",
      provider: "ergo",
      modelId: "amazon.ergo-1.0",
      promptVersion: EXTRACTION_PROMPT_VERSION,
      inputHash: hashPromptInput([EXTRACTION_PROMPT_VERSION, text.slice(0, 64)]),
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      costUsd: 0,
      latencyMs: 0,
      ok: false,
      error: message,
      meta: { role: "shadow", live, shadow: null, fieldConfidence: null },
    });
  }
}

export function shadowExtractionEnabled(): boolean {
  return process.env.ERGO_EXTRACTION_SHADOW === "1";
}

export async function extractContractFromText(text: string): Promise<ContractExtraction> {
  const live = await extractWithClaude(text);
  if (shadowExtractionEnabled()) {
    await runErgoShadow(text, live);
  }
  return live;
}

export async function extractContractFromPdf(bytes: Uint8Array): Promise<ContractExtraction> {
  const text = await extractPdfText(bytes);
  return extractContractFromText(text);
}

/** Test helper: recent instrumentation rows (includes shadow when enabled). */
export { peekModelCallLog };
