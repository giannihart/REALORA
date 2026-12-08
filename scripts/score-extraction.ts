/**
 * Field-level extraction scorecard against every fixtures/*.ground-truth.json
 * with a matching PDF. Usage: npm run score:extraction
 *
 * Parsing / scoring come from src/lib/services/extraction-core.ts (live path).
 * model.call rows go through recordModelCall (model-instrumentation.ts).
 * Does not change the scorer, normalizer, prompt, or schema.
 */
import Module from "node:module";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import {
  EXTRACTION_PROMPT_VERSION,
  EXTRACTION_SCORE_FIELDS,
  SCHEMA_INSTRUCTIONS,
  extractionUserPrompt,
  fieldConfidenceMap,
  normalizeExtraction,
  parseExtractionJson,
} from "../src/lib/services/extraction-core";
import { EMPTY_EXTRACTION } from "../src/lib/services/extraction-types";
import type { ContractExtraction } from "../src/lib/services/extraction-types";

// model-instrumentation / ergo / router use `import "server-only"`.
// Scripts run outside Next; stub the marker before those modules load.
const mod = Module as typeof Module & {
  _load: (request: string, parent: unknown, isMain: boolean) => unknown;
};
const origLoad = mod._load.bind(Module);
mod._load = function (request: string, parent: unknown, isMain: boolean) {
  if (request === "server-only") return {};
  return origLoad(request, parent, isMain);
};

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

type ManifestFixture = {
  id: string;
  messy: boolean;
  dealShape: string;
  documentCondition: string;
};

function loadManifest(): ManifestFixture[] {
  const path = resolve(process.cwd(), "fixtures/scorecard-manifest.json");
  if (!existsSync(path)) return [];
  const raw = JSON.parse(readFileSync(path, "utf8")) as {
    fixtures: ManifestFixture[];
  };
  return raw.fixtures ?? [];
}

function discoverFixtures(): { id: string; pdfPath: string; groundPath: string }[] {
  const dir = resolve(process.cwd(), "fixtures");
  const files = readdirSync(dir);
  const grounds = files.filter((f) => f.endsWith(".ground-truth.json"));
  const out: { id: string; pdfPath: string; groundPath: string }[] = [];
  for (const g of grounds) {
    const id = basename(g, ".ground-truth.json");
    const pdfPath = resolve(dir, `${id}.pdf`);
    const groundPath = resolve(dir, g);
    if (!existsSync(pdfPath)) {
      console.error(`Missing PDF for fixture ${id}: ${pdfPath}`);
      process.exit(1);
    }
    out.push({ id, pdfPath, groundPath });
  }
  // Stable order: sample-contract first, then alpha.
  out.sort((a, b) => {
    if (a.id === "sample-contract") return -1;
    if (b.id === "sample-contract") return 1;
    return a.id.localeCompare(b.id);
  });
  return out;
}

function getField(ex: unknown, path: string): unknown {
  const parts = path.split(".");
  let cur: unknown = ex;
  for (const p of parts) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

function fieldEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

async function extractPdfText(bytes: Uint8Array): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // Same getDocument options as src/lib/services/extraction.ts extractPdfText.
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    useSystemFonts: true,
  });
  const doc = await task.promise;
  const pages: string[] = [];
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

type ProviderResult = {
  available: boolean;
  error?: string;
  extraction: ContractExtraction;
  rawText?: string;
  costUsd: number;
  latencyMs: number;
  inputTokens?: number;
  outputTokens?: number;
  modelId?: string;
};

async function loadInstrumented() {
  const [{ recordModelCall, claudeCostUsd, ergoCostUsd, hashPromptInput }, ergo, router] =
    await Promise.all([
      import("../src/lib/services/model-instrumentation"),
      import("../src/lib/services/ergo-bedrock"),
      import("../src/lib/services/model-router"),
    ]);
  return {
    recordModelCall,
    claudeCostUsd,
    ergoCostUsd,
    hashPromptInput,
    ERGO_MODEL_ID: ergo.ERGO_MODEL_ID,
    ergoAvailable: ergo.ergoAvailable,
    resolveClaudeModelId: router.resolveClaudeModelId,
  };
}

async function runClaude(
  text: string,
  deps: Awaited<ReturnType<typeof loadInstrumented>>,
  fixtureId: string,
): Promise<ProviderResult> {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  const modelId = deps.resolveClaudeModelId();
  if (!key) {
    return {
      available: false,
      error: "ANTHROPIC_API_KEY missing",
      extraction: { ...EMPTY_EXTRACTION },
      costUsd: 0,
      latencyMs: 0,
    };
  }
  const Anthropic = (await import("@anthropic-ai/sdk")).default;
  const client = new Anthropic({ apiKey: key });
  const user = extractionUserPrompt(text);
  const inputHash = deps.hashPromptInput([
    EXTRACTION_PROMPT_VERSION,
    SCHEMA_INSTRUCTIONS,
    user,
  ]);
  const started = Date.now();
  try {
    const message = await client.messages.create({
      model: modelId,
      max_tokens: 2000,
      system: SCHEMA_INSTRUCTIONS,
      messages: [{ role: "user", content: user }],
    });
    const latencyMs = Date.now() - started;
    const block = message.content.find((c) => c.type === "text");
    const raw = block && "text" in block ? block.text : "";
    const inputTokens = message.usage?.input_tokens ?? 0;
    const outputTokens = message.usage?.output_tokens ?? 0;
    const costUsd = deps.claudeCostUsd(inputTokens, outputTokens);
    await deps.recordModelCall({
      capability: "extract",
      provider: "claude",
      modelId,
      promptVersion: EXTRACTION_PROMPT_VERSION,
      inputHash,
      inputTokens,
      outputTokens,
      cachedInputTokens: 0,
      costUsd,
      latencyMs,
      ok: true,
      meta: { role: "harness", fixture: fixtureId },
    });
    return {
      available: true,
      extraction: parseExtractionJson(raw),
      rawText: raw,
      costUsd,
      latencyMs,
      inputTokens,
      outputTokens,
      modelId,
    };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const error = err instanceof Error ? err.message : String(err);
    await deps.recordModelCall({
      capability: "extract",
      provider: "claude",
      modelId,
      promptVersion: EXTRACTION_PROMPT_VERSION,
      inputHash,
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      costUsd: 0,
      latencyMs,
      ok: false,
      error,
      meta: { role: "harness", fixture: fixtureId },
    });
    return {
      available: false,
      error,
      extraction: { ...EMPTY_EXTRACTION },
      costUsd: 0,
      latencyMs,
    };
  }
}

async function runErgo(
  text: string,
  deps: Awaited<ReturnType<typeof loadInstrumented>>,
  fixtureId: string,
): Promise<ProviderResult> {
  const modelId = deps.ERGO_MODEL_ID;
  if (!deps.ergoAvailable()) {
    return {
      available: false,
      error: "Bedrock credentials / region absent",
      extraction: { ...EMPTY_EXTRACTION },
      costUsd: 0,
      latencyMs: 0,
    };
  }
  const user = extractionUserPrompt(text);
  const inputHash = deps.hashPromptInput([
    EXTRACTION_PROMPT_VERSION,
    SCHEMA_INSTRUCTIONS,
    user,
  ]);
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
        modelId,
        messages: [
          {
            role: "user",
            content: [{ text: user }],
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
    const costUsd = deps.ergoCostUsd(inputTokens, outputTokens, cachedInputTokens);
    await deps.recordModelCall({
      capability: "extract",
      provider: "ergo",
      modelId,
      promptVersion: EXTRACTION_PROMPT_VERSION,
      inputHash,
      inputTokens,
      outputTokens,
      cachedInputTokens,
      costUsd,
      latencyMs,
      ok: true,
      meta: { role: "harness", fixture: fixtureId },
    });
    return {
      available: true,
      extraction: parseExtractionJson(raw),
      rawText: raw,
      costUsd,
      latencyMs,
      inputTokens,
      outputTokens,
      modelId,
    };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    await deps.recordModelCall({
      capability: "extract",
      provider: "ergo",
      modelId,
      promptVersion: EXTRACTION_PROMPT_VERSION,
      inputHash,
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      costUsd: 0,
      latencyMs: 0,
      ok: false,
      error,
      meta: { role: "harness", fixture: fixtureId },
    });
    return {
      available: false,
      error,
      extraction: { ...EMPTY_EXTRACTION },
      costUsd: 0,
      latencyMs: 0,
    };
  }
}

type FieldScore = {
  field: string;
  ok: boolean;
  confidence: number;
  got: unknown;
  want: unknown;
};

function scoreFields(
  ground: ContractExtraction,
  result: ProviderResult,
): { hit: number; total: number; scores: FieldScore[]; wrong: string[]; highConfidenceMisses: string[] } {
  const confidenceMap = fieldConfidenceMap(result.extraction, ground);
  const scores: FieldScore[] = [];
  const wrong: string[] = [];
  const highConfidenceMisses: string[] = [];
  let hit = 0;
  for (const field of EXTRACTION_SCORE_FIELDS) {
    const got = getField(result.extraction, field);
    const want = getField(ground, field);
    const ok = fieldEqual(got, want);
    const confidence = confidenceMap[field] ?? (ok ? 1 : 0);
    if (ok) hit += 1;
    else {
      wrong.push(field);
      if (confidence >= 0.8) highConfidenceMisses.push(field);
    }
    scores.push({ field, ok, confidence, got, want });
  }
  return {
    hit,
    total: EXTRACTION_SCORE_FIELDS.length,
    scores,
    wrong,
    highConfidenceMisses,
  };
}

function printProvider(
  name: string,
  ground: ContractExtraction,
  result: ProviderResult,
) {
  console.log(`\n=== ${name} ===`);
  if (!result.available) {
    console.log("status: UNAVAILABLE");
    console.log(`reason: ${result.error ?? "unknown"}`);
    return {
      available: false as const,
      hit: 0,
      total: EXTRACTION_SCORE_FIELDS.length,
      scores: [] as FieldScore[],
      wrong: [] as string[],
      highConfidenceMisses: [] as string[],
      accuracy: 0,
    };
  }
  const scored = scoreFields(ground, result);
  for (const row of scored.scores) {
    console.log(
      `${row.ok ? "PASS" : "FAIL"}  ${row.field.padEnd(32)} confidence=${row.confidence.toFixed(1)} got=${JSON.stringify(row.got)} want=${JSON.stringify(row.want)}`,
    );
  }
  const accuracy = scored.hit / scored.total;
  console.log(`accuracy: ${(accuracy * 100).toFixed(1)}% (${scored.hit}/${scored.total})`);
  console.log(`tokens_in: ${result.inputTokens ?? 0}`);
  console.log(`tokens_out: ${result.outputTokens ?? 0}`);
  console.log(`cost_usd: ${result.costUsd.toFixed(6)}`);
  console.log(`latency_ms: ${result.latencyMs}`);
  if (scored.wrong.length) {
    console.log(`wrong_fields: ${scored.wrong.join(", ")}`);
  }
  if (scored.highConfidenceMisses.length) {
    console.log(
      `high_confidence_misses (>=0.8): ${scored.highConfidenceMisses.join(", ")}`,
    );
  } else {
    console.log("high_confidence_misses (>=0.8): none");
  }
  if (result.rawText && scored.wrong.length) {
    console.log("--- raw_model_json_slice ---");
    console.log(result.rawText.slice(0, 4000));
    console.log("--- end_raw_model_json_slice ---");
  }
  return { available: true as const, accuracy, ...scored };
}

type FixtureClaudeResult = {
  id: string;
  messy: boolean;
  unrun: boolean;
  unrunReason?: string;
  hit: number;
  total: number;
  costUsd: number;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  scores: FieldScore[];
  wrong: string[];
  rawText?: string;
};

async function main() {
  const deps = await loadInstrumented();
  const claudeModelId = deps.resolveClaudeModelId();
  const manifest = loadManifest();
  const messyIds = new Set(manifest.filter((f) => f.messy).map((f) => f.id));
  const fixtures = discoverFixtures();

  console.log("REALORA extraction scorecard");
  console.log(`prompt: ${EXTRACTION_PROMPT_VERSION}`);
  console.log(`fixtures: ${fixtures.length}`);
  console.log(
    `input_hash: ${createHash("sha256").update(SCHEMA_INSTRUCTIONS).digest("hex").slice(0, 12)}…`,
  );
  console.log(`claude_model: ${claudeModelId}`);
  console.log(`ergo_model: ${deps.ERGO_MODEL_ID}`);

  const claudeConfigured = Boolean(process.env.ANTHROPIC_API_KEY?.trim());
  const ergoConfigured = deps.ergoAvailable();
  let anyConfiguredUnreachable = false;

  const claudeResults: FixtureClaudeResult[] = [];
  const confidenceBuckets = new Map<string, { n: number; correct: number }>();

  for (const fixture of fixtures) {
    const meta = manifest.find((m) => m.id === fixture.id);
    const messy = messyIds.has(fixture.id);
    console.log(`\n######## fixture: ${fixture.id}${messy ? " [messy]" : ""} ########`);
    if (meta) {
      console.log(`deal_shape: ${meta.dealShape}`);
      console.log(`document_condition: ${meta.documentCondition}`);
    }
    console.log(`pdf: ${fixture.pdfPath}`);

    const ground = normalizeExtraction(
      JSON.parse(readFileSync(fixture.groundPath, "utf8")) as Record<string, unknown>,
    );
    const pdfBytes = new Uint8Array(readFileSync(fixture.pdfPath));
    const text = await extractPdfText(pdfBytes);
    console.log(`pdf_text_chars: ${text.length}`);

    const claude = await runClaude(text, deps, fixture.id);
    const ergo = await runErgo(text, deps, fixture.id);

    const claudeScore = printProvider(`claude (${claudeModelId}) · ${fixture.id}`, ground, claude);
    printProvider(`ergo (${deps.ERGO_MODEL_ID}) · ${fixture.id}`, ground, ergo);

    if (claudeConfigured && !claude.available) {
      anyConfiguredUnreachable = true;
      console.error(`UNRUN fixture=${fixture.id} reason=${claude.error}`);
      claudeResults.push({
        id: fixture.id,
        messy,
        unrun: true,
        unrunReason: claude.error,
        hit: 0,
        total: EXTRACTION_SCORE_FIELDS.length,
        costUsd: 0,
        latencyMs: claude.latencyMs,
        inputTokens: 0,
        outputTokens: 0,
        scores: [],
        wrong: [],
      });
      continue;
    }
    if (ergoConfigured && !ergo.available) {
      anyConfiguredUnreachable = true;
    }

    if (claude.available && claudeScore.available) {
      for (const row of claudeScore.scores) {
        const key = row.confidence.toFixed(1);
        const bucket = confidenceBuckets.get(key) ?? { n: 0, correct: 0 };
        bucket.n += 1;
        if (row.ok) bucket.correct += 1;
        confidenceBuckets.set(key, bucket);
      }
      claudeResults.push({
        id: fixture.id,
        messy,
        unrun: false,
        hit: claudeScore.hit,
        total: claudeScore.total,
        costUsd: claude.costUsd,
        latencyMs: claude.latencyMs,
        inputTokens: claude.inputTokens ?? 0,
        outputTokens: claude.outputTokens ?? 0,
        scores: claudeScore.scores,
        wrong: claudeScore.wrong,
        rawText: claude.rawText,
      });
    } else if (!claudeConfigured) {
      claudeResults.push({
        id: fixture.id,
        messy,
        unrun: true,
        unrunReason: "ANTHROPIC_API_KEY missing",
        hit: 0,
        total: EXTRACTION_SCORE_FIELDS.length,
        costUsd: 0,
        latencyMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        scores: [],
        wrong: [],
      });
    }
  }

  // --- Set-level summary (claude) ---
  console.log("\n######## SET SUMMARY (claude) ########");
  const run = claudeResults.filter((r) => !r.unrun);
  const unrun = claudeResults.filter((r) => r.unrun);
  const totalHit = run.reduce((s, r) => s + r.hit, 0);
  const totalFields = run.reduce((s, r) => s + r.total, 0);
  const totalCost = run.reduce((s, r) => s + r.costUsd, 0);
  const totalLatency = run.reduce((s, r) => s + r.latencyMs, 0);
  const totalIn = run.reduce((s, r) => s + r.inputTokens, 0);
  const totalOut = run.reduce((s, r) => s + r.outputTokens, 0);

  const messyRun = run.filter((r) => r.messy);
  const messyHit = messyRun.reduce((s, r) => s + r.hit, 0);
  const messyFields = messyRun.reduce((s, r) => s + r.total, 0);

  console.log(`fixtures_scored: ${run.length}`);
  console.log(`fixtures_unrun: ${unrun.length}`);
  for (const u of unrun) {
    console.log(`  unrun: ${u.id} — ${u.unrunReason}`);
  }
  console.log(
    `overall_field_accuracy: ${totalFields ? ((totalHit / totalFields) * 100).toFixed(1) : "n/a"}% (${totalHit}/${totalFields})`,
  );
  console.log(
    `messy_subset_accuracy: ${messyFields ? ((messyHit / messyFields) * 100).toFixed(1) : "n/a"}% (${messyHit}/${messyFields}) messy_fixtures=${messyRun.map((r) => r.id).join(",") || "none"}`,
  );
  console.log(`total_cost_usd: ${totalCost.toFixed(6)}`);
  console.log(`total_latency_ms: ${totalLatency}`);
  console.log(`total_tokens_in: ${totalIn}`);
  console.log(`total_tokens_out: ${totalOut}`);
  console.log("per_contract:");
  for (const r of claudeResults) {
    if (r.unrun) {
      console.log(`  ${r.id}: UNRUN (${r.unrunReason})`);
      continue;
    }
    console.log(
      `  ${r.id}${r.messy ? " [messy]" : ""}: ${(r.hit / r.total * 100).toFixed(1)}% (${r.hit}/${r.total}) cost_usd=${r.costUsd.toFixed(6)} latency_ms=${r.latencyMs} tokens_in=${r.inputTokens} tokens_out=${r.outputTokens}`,
    );
  }

  const missList: string[] = [];
  for (const r of run) {
    for (const field of r.wrong) {
      const row = r.scores.find((s) => s.field === field)!;
      missList.push(
        `${r.id}.${field} got=${JSON.stringify(row.got)} want=${JSON.stringify(row.want)}`,
      );
    }
  }
  console.log(`miss_count: ${missList.length}`);
  if (missList.length) {
    console.log("miss_list:");
    for (const m of missList) console.log(`  ${m}`);
  } else {
    console.log("miss_list: none");
  }

  console.log("confidence_vs_accuracy:");
  const keys = [...confidenceBuckets.keys()].sort();
  for (const key of keys) {
    const b = confidenceBuckets.get(key)!;
    console.log(
      `  confidence=${key}: n=${b.n} correct=${b.correct} accuracy=${((b.correct / b.n) * 100).toFixed(1)}%`,
    );
  }

  if (anyConfiguredUnreachable) {
    console.error("\nHarness could not reach a configured provider for at least one fixture.");
    process.exit(1);
  }

  if (!claudeConfigured && !ergoConfigured) {
    console.log("\nBoth providers unavailable — reported, not scored.");
    process.exit(0);
  }

  console.log("\nDone.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
