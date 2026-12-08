/**
 * Field-level extraction scorecard against fixtures/sample-contract.*.
 * Usage: node scripts/score-extraction.mjs
 *
 * Reports per provider (claude / ergo): field accuracy, cost, latency.
 * Exit non-zero if a configured provider cannot be reached.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

function loadEnv() {
  for (const file of [".env.local", ".env"]) {
    const path = resolve(process.cwd(), file);
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, "utf8").split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq < 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const value = trimmed.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
      if (!process.env[key]) process.env[key] = value;
    }
  }
}

loadEnv();

const EXTRACTION_PROMPT_VERSION = "contract-extract-v1";
/** Same default / override as src/lib/services/model-router.ts resolveClaudeModelId(). */
const CLAUDE_MODEL_ID =
  process.env.CLAUDE_MODEL_ID?.trim() || "claude-sonnet-5-5";
const ERGO_MODEL_ID = "amazon.ergo-1.0";

const SCHEMA_INSTRUCTIONS = `Extract a New York residential contract of sale into JSON.
Return ONLY JSON matching this shape:
{
  "parties": { "seller": string|null, "buyer": string|null },
  "premisesAddress": string|null,
  "purchasePriceCents": number|null,
  "contractDate": string|null,
  "deposit": { "amountCents": number|null, "holderName": string|null },
  "financing": { "type": string|null, "mortgageAmountCents": number|null, "commitmentDeadline": string|null },
  "closing": { "onOrAbout": string|null, "outsideDate": string|null },
  "contingencies": [{ "name": string, "date": string|null }],
  "condoRider": boolean|null,
  "inclusionsNotes": string|null,
  "exclusionsNotes": string|null
}
Rules:
- Money in integer cents (e.g. $2,150,000 = 215000000).
- Dates as YYYY-MM-DD.
- If a field is not explicitly stated, use null. Never guess.
- condoRider is true only if a condo rider is mentioned as present; false if the contract says there is none; null if silent.
- contingencies: only named contingencies with any stated date.`;

const FIELDS = [
  "parties.seller",
  "parties.buyer",
  "premisesAddress",
  "purchasePriceCents",
  "contractDate",
  "deposit.amountCents",
  "deposit.holderName",
  "financing.type",
  "financing.mortgageAmountCents",
  "financing.commitmentDeadline",
  "closing.onOrAbout",
  "closing.outsideDate",
  "contingencies",
  "condoRider",
  "inclusionsNotes",
  "exclusionsNotes",
];

const EMPTY = {
  parties: { seller: null, buyer: null },
  premisesAddress: null,
  purchasePriceCents: null,
  contractDate: null,
  deposit: { amountCents: null, holderName: null },
  financing: { type: null, mortgageAmountCents: null, commitmentDeadline: null },
  closing: { onOrAbout: null, outsideDate: null },
  contingencies: [],
  condoRider: null,
  inclusionsNotes: null,
  exclusionsNotes: null,
};

function asString(value) {
  if (typeof value !== "string") return null;
  const t = value.trim();
  return t ? t : null;
}

function asCents(value) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
  if (typeof value === "string" && value.trim()) {
    const n = Number(value.replace(/[^0-9.-]/g, ""));
    return Number.isFinite(n) ? Math.round(n) : null;
  }
  return null;
}

function asBool(value) {
  if (typeof value === "boolean") return value;
  return null;
}

function normalize(raw) {
  const parties = raw.parties ?? {};
  const deposit = raw.deposit ?? {};
  const financing = raw.financing ?? {};
  const closing = raw.closing ?? {};
  const contingencies = Array.isArray(raw.contingencies) ? raw.contingencies : [];
  return {
    parties: {
      seller: asString(parties.seller),
      buyer: asString(parties.buyer),
    },
    premisesAddress: asString(raw.premisesAddress),
    purchasePriceCents: asCents(raw.purchasePriceCents),
    contractDate: asString(raw.contractDate),
    deposit: {
      amountCents: asCents(deposit.amountCents),
      holderName: asString(deposit.holderName),
    },
    financing: {
      type: asString(financing.type),
      mortgageAmountCents: asCents(financing.mortgageAmountCents),
      commitmentDeadline: asString(financing.commitmentDeadline),
    },
    closing: {
      onOrAbout: asString(closing.onOrAbout),
      outsideDate: asString(closing.outsideDate),
    },
    contingencies: contingencies
      .map((item) => {
        if (!item || typeof item !== "object") return null;
        const name = asString(item.name);
        if (!name) return null;
        return { name, date: asString(item.date) };
      })
      .filter(Boolean),
    condoRider: asBool(raw.condoRider),
    inclusionsNotes: asString(raw.inclusionsNotes),
    exclusionsNotes: asString(raw.exclusionsNotes),
  };
}

function parseExtractionJson(raw) {
  const jsonStart = raw.indexOf("{");
  const jsonEnd = raw.lastIndexOf("}");
  if (jsonStart < 0 || jsonEnd < jsonStart) return { ...EMPTY };
  try {
    return normalize(JSON.parse(raw.slice(jsonStart, jsonEnd + 1)));
  } catch {
    return { ...EMPTY };
  }
}

function getField(ex, path) {
  const parts = path.split(".");
  let cur = ex;
  for (const p of parts) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = cur[p];
  }
  return cur;
}

function fieldEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function userPrompt(text) {
  return `Contract text:\n\n${text.slice(0, 40000)}`;
}

function claudeCostUsd(inputTokens, outputTokens) {
  return (inputTokens / 1_000_000) * 3 + (outputTokens / 1_000_000) * 15;
}

function ergoCostUsd(inputTokens, outputTokens, cachedInputTokens = 0) {
  return (
    (inputTokens / 1_000_000) * 1 +
    (outputTokens / 1_000_000) * 3 +
    (cachedInputTokens / 1_000_000) * 0.03
  );
}

function ergoAvailable() {
  return Boolean(
    process.env.AWS_ACCESS_KEY_ID?.trim() &&
      process.env.AWS_SECRET_ACCESS_KEY?.trim() &&
      (process.env.AWS_REGION?.trim() || process.env.AWS_DEFAULT_REGION?.trim()),
  );
}

async function extractPdfText(bytes) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({
    data: bytes,
    disableWorker: true,
    isEvalSupported: false,
    useSystemFonts: true,
  });
  const doc = await task.promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    pages.push(
      content.items
        .map((item) => ("str" in item ? item.str : ""))
        .filter(Boolean)
        .join(" "),
    );
  }
  return pages.join("\n\n");
}

async function runClaude(text) {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) {
    return {
      available: false,
      error: "ANTHROPIC_API_KEY missing",
      extraction: { ...EMPTY },
      costUsd: 0,
      latencyMs: 0,
    };
  }
  const Anthropic = (await import("@anthropic-ai/sdk")).default;
  const client = new Anthropic({ apiKey: key });
  const started = Date.now();
  try {
    const message = await client.messages.create({
      model: CLAUDE_MODEL_ID,
      max_tokens: 2000,
      system: SCHEMA_INSTRUCTIONS,
      messages: [{ role: "user", content: userPrompt(text) }],
    });
    const latencyMs = Date.now() - started;
    const block = message.content.find((c) => c.type === "text");
    const raw = block && "text" in block ? block.text : "";
    const inputTokens = message.usage?.input_tokens ?? 0;
    const outputTokens = message.usage?.output_tokens ?? 0;
    return {
      available: true,
      extraction: parseExtractionJson(raw),
      costUsd: claudeCostUsd(inputTokens, outputTokens),
      latencyMs,
      inputTokens,
      outputTokens,
    };
  } catch (err) {
    return {
      available: false,
      error: err instanceof Error ? err.message : String(err),
      extraction: { ...EMPTY },
      costUsd: 0,
      latencyMs: Date.now() - started,
    };
  }
}

async function runErgo(text) {
  if (!ergoAvailable()) {
    return {
      available: false,
      error: "Bedrock credentials / region absent",
      extraction: { ...EMPTY },
      costUsd: 0,
      latencyMs: 0,
    };
  }
  try {
    const { BedrockRuntimeClient, ConverseCommand } = await import(
      "@aws-sdk/client-bedrock-runtime"
    );
    const region =
      process.env.AWS_REGION?.trim() ||
      process.env.AWS_DEFAULT_REGION?.trim() ||
      "us-east-1";
    const client = new BedrockRuntimeClient({ region });
    const started = Date.now();
    const response = await client.send(
      new ConverseCommand({
        modelId: ERGO_MODEL_ID,
        messages: [
          {
            role: "user",
            content: [{ text: userPrompt(text) }],
          },
        ],
        system: [{ text: SCHEMA_INSTRUCTIONS }],
        inferenceConfig: { maxTokens: 2000 },
      }),
    );
    const latencyMs = Date.now() - started;
    const blocks = response.output?.message?.content ?? [];
    const raw = blocks
      .map((b) => ("text" in b && typeof b.text === "string" ? b.text : ""))
      .join("");
    const inputTokens = response.usage?.inputTokens ?? 0;
    const outputTokens = response.usage?.outputTokens ?? 0;
    const cachedInputTokens = response.usage?.cacheReadInputTokens ?? 0;
    return {
      available: true,
      extraction: parseExtractionJson(raw),
      costUsd: ergoCostUsd(inputTokens, outputTokens, cachedInputTokens),
      latencyMs,
      inputTokens,
      outputTokens,
    };
  } catch (err) {
    return {
      available: false,
      error: err instanceof Error ? err.message : String(err),
      extraction: { ...EMPTY },
      costUsd: 0,
      latencyMs: 0,
    };
  }
}

function printProvider(name, ground, result) {
  console.log(`\n=== ${name} ===`);
  if (!result.available) {
    console.log("status: UNAVAILABLE");
    console.log(`reason: ${result.error ?? "unknown"}`);
    return { available: false, wrong: [], highConfidenceMisses: [] };
  }
  let hit = 0;
  const wrong = [];
  const highConfidenceMisses = [];
  for (const field of FIELDS) {
    const got = getField(result.extraction, field);
    const want = getField(ground, field);
    const ok = fieldEqual(got, want);
    // Binary confidence from match (same idea as fieldConfidenceMap in extraction-core).
    const confidence = ok ? 1 : 0;
    if (ok) hit += 1;
    else {
      wrong.push(field);
      if (confidence >= 0.8) highConfidenceMisses.push(field);
    }
    console.log(
      `${ok ? "PASS" : "FAIL"}  ${field.padEnd(32)} confidence=${confidence.toFixed(1)} got=${JSON.stringify(got)} want=${JSON.stringify(want)}`,
    );
  }
  const accuracy = hit / FIELDS.length;
  console.log(`accuracy: ${(accuracy * 100).toFixed(1)}% (${hit}/${FIELDS.length})`);
  console.log(`tokens_in: ${result.inputTokens ?? 0}`);
  console.log(`tokens_out: ${result.outputTokens ?? 0}`);
  console.log(`cost_usd: ${result.costUsd.toFixed(6)}`);
  console.log(`latency_ms: ${result.latencyMs}`);
  if (wrong.length) {
    console.log(`wrong_fields: ${wrong.join(", ")}`);
  }
  if (highConfidenceMisses.length) {
    console.log(
      `high_confidence_misses (>=0.8): ${highConfidenceMisses.join(", ")}`,
    );
  } else {
    console.log("high_confidence_misses (>=0.8): none");
  }
  return { available: true, accuracy, wrong, highConfidenceMisses };
}

async function main() {
  const pdfPath = resolve(process.cwd(), "fixtures/sample-contract.pdf");
  const groundPath = resolve(
    process.cwd(),
    "fixtures/sample-contract.ground-truth.json",
  );
  if (!existsSync(pdfPath) || !existsSync(groundPath)) {
    console.error("Missing fixtures/sample-contract.pdf or ground-truth.json");
    process.exit(1);
  }

  const ground = JSON.parse(readFileSync(groundPath, "utf8"));
  const pdfBytes = new Uint8Array(readFileSync(pdfPath));

  console.log("REALORA extraction scorecard");
  console.log(`prompt: ${EXTRACTION_PROMPT_VERSION}`);
  console.log(`fixture: ${pdfPath}`);
  console.log(
    `input_hash: ${createHash("sha256").update(SCHEMA_INSTRUCTIONS).digest("hex").slice(0, 12)}…`,
  );

  const text = await extractPdfText(pdfBytes);
  console.log(`pdf_text_chars: ${text.length}`);

  const claude = await runClaude(text);
  const ergo = await runErgo(text);

  printProvider(`claude (${CLAUDE_MODEL_ID})`, ground, claude);
  printProvider(`ergo (${ERGO_MODEL_ID})`, ground, ergo);

  const claudeConfigured = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  const ergoConfigured = ergoAvailable();
  const unreachable =
    (claudeConfigured && !claude.available) || (ergoConfigured && !ergo.available);

  if (unreachable) {
    console.error("\nHarness could not reach a configured provider.");
    process.exit(1);
  }

  if (!claude.available && !ergo.available) {
    console.log("\nBoth providers unavailable — reported, not scored.");
    process.exit(0);
  }

  console.log("\nDone.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
