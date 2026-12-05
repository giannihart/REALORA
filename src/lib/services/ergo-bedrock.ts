import "server-only";
import {
  BedrockRuntimeClient,
  ConverseCommand,
  type ContentBlock,
  type Message,
} from "@aws-sdk/client-bedrock-runtime";

export const ERGO_MODEL_ID = "amazon.ergo-1.0";

export function ergoAvailable(): boolean {
  const key = Boolean(process.env.AWS_ACCESS_KEY_ID?.trim());
  const secret = Boolean(process.env.AWS_SECRET_ACCESS_KEY?.trim());
  const region = Boolean(
    process.env.AWS_REGION?.trim() || process.env.AWS_DEFAULT_REGION?.trim(),
  );
  return key && secret && region;
}

function assertTextOnly(payload: unknown): void {
  if (payload == null) return;
  if (typeof payload === "string") return;
  if (Buffer.isBuffer(payload) || payload instanceof Uint8Array) {
    throw new Error(
      "Ergo 1.0 is text-only in this release. Pass extracted text (e.g. via extractPdfText), not image or binary payloads.",
    );
  }
  if (typeof payload === "object") {
    const row = payload as Record<string, unknown>;
    for (const value of Object.values(row)) {
      if (
        Buffer.isBuffer(value) ||
        value instanceof Uint8Array ||
        (typeof Blob !== "undefined" && value instanceof Blob)
      ) {
        throw new Error(
          "Ergo 1.0 is text-only in this release. Pass extracted text (e.g. via extractPdfText), not image or binary payloads.",
        );
      }
    }
  }
}

export type ErgoConverseInput = {
  system?: string;
  userText: string;
  maxTokens?: number;
};

export type ErgoConverseResult = {
  text: string;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  latencyMs: number;
};

function client(): BedrockRuntimeClient {
  const region =
    process.env.AWS_REGION?.trim() ||
    process.env.AWS_DEFAULT_REGION?.trim() ||
    "us-east-1";
  return new BedrockRuntimeClient({ region });
}

/**
 * Bedrock Converse against amazon.ergo-1.0. Server-only; credentials from the
 * standard AWS env chain. Rejects image/buffer payloads at the boundary.
 */
export async function ergoConverse(
  input: ErgoConverseInput,
): Promise<ErgoConverseResult> {
  assertTextOnly(input);
  assertTextOnly(input.userText);
  assertTextOnly(input.system);

  if (!ergoAvailable()) {
    throw new Error(
      "Ergo is unavailable until AWS_REGION, AWS_ACCESS_KEY_ID, and AWS_SECRET_ACCESS_KEY are set.",
    );
  }

  const messages: Message[] = [
    {
      role: "user",
      content: [{ text: input.userText } satisfies ContentBlock],
    },
  ];

  const started = Date.now();
  const response = await client().send(
    new ConverseCommand({
      modelId: ERGO_MODEL_ID,
      messages,
      system: input.system
        ? [{ text: input.system }]
        : undefined,
      inferenceConfig: {
        maxTokens: input.maxTokens ?? 2000,
      },
    }),
  );
  const latencyMs = Date.now() - started;

  const blocks = response.output?.message?.content ?? [];
  const text = blocks
    .map((b) => ("text" in b && typeof b.text === "string" ? b.text : ""))
    .join("");

  const usage = response.usage;
  return {
    text,
    modelId: ERGO_MODEL_ID,
    inputTokens: usage?.inputTokens ?? 0,
    outputTokens: usage?.outputTokens ?? 0,
    cachedInputTokens: usage?.cacheReadInputTokens ?? 0,
    latencyMs,
  };
}
