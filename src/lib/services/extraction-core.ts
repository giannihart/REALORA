import type { ContractExtraction } from "@/lib/services/extraction-types";
import { EMPTY_EXTRACTION } from "@/lib/services/extraction-types";

export const EXTRACTION_PROMPT_VERSION = "contract-extract-v1";

export const SCHEMA_INSTRUCTIONS = `Extract a New York residential contract of sale into JSON.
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

function asString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim();
  return t ? t : null;
}

function asCents(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
  if (typeof value === "string" && value.trim()) {
    const n = Number(value.replace(/[^0-9.-]/g, ""));
    return Number.isFinite(n) ? Math.round(n) : null;
  }
  return null;
}

function asBool(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  return null;
}

export function normalizeExtraction(raw: Record<string, unknown>): ContractExtraction {
  const parties = (raw.parties ?? {}) as Record<string, unknown>;
  const deposit = (raw.deposit ?? {}) as Record<string, unknown>;
  const financing = (raw.financing ?? {}) as Record<string, unknown>;
  const closing = (raw.closing ?? {}) as Record<string, unknown>;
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
        const row = item as Record<string, unknown>;
        const name = asString(row.name);
        if (!name) return null;
        return { name, date: asString(row.date) };
      })
      .filter((row): row is { name: string; date: string | null } => row != null),
    condoRider: asBool(raw.condoRider),
    inclusionsNotes: asString(raw.inclusionsNotes),
    exclusionsNotes: asString(raw.exclusionsNotes),
  };
}

export function parseExtractionJson(raw: string): ContractExtraction {
  const jsonStart = raw.indexOf("{");
  const jsonEnd = raw.lastIndexOf("}");
  if (jsonStart < 0 || jsonEnd < jsonStart) return { ...EMPTY_EXTRACTION };
  try {
    const parsed = JSON.parse(raw.slice(jsonStart, jsonEnd + 1)) as Record<
      string,
      unknown
    >;
    return normalizeExtraction(parsed);
  } catch {
    return { ...EMPTY_EXTRACTION };
  }
}

function fieldEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Per-field confidence vs a reference extraction (1 = match, 0 = mismatch). */
export function fieldConfidenceMap(
  candidate: ContractExtraction,
  reference: ContractExtraction,
): Record<string, number> {
  return {
    "parties.seller": fieldEqual(candidate.parties.seller, reference.parties.seller)
      ? 1
      : 0,
    "parties.buyer": fieldEqual(candidate.parties.buyer, reference.parties.buyer)
      ? 1
      : 0,
    premisesAddress: fieldEqual(candidate.premisesAddress, reference.premisesAddress)
      ? 1
      : 0,
    purchasePriceCents: fieldEqual(
      candidate.purchasePriceCents,
      reference.purchasePriceCents,
    )
      ? 1
      : 0,
    contractDate: fieldEqual(candidate.contractDate, reference.contractDate) ? 1 : 0,
    "deposit.amountCents": fieldEqual(
      candidate.deposit.amountCents,
      reference.deposit.amountCents,
    )
      ? 1
      : 0,
    "deposit.holderName": fieldEqual(
      candidate.deposit.holderName,
      reference.deposit.holderName,
    )
      ? 1
      : 0,
    "financing.type": fieldEqual(candidate.financing.type, reference.financing.type)
      ? 1
      : 0,
    "financing.mortgageAmountCents": fieldEqual(
      candidate.financing.mortgageAmountCents,
      reference.financing.mortgageAmountCents,
    )
      ? 1
      : 0,
    "financing.commitmentDeadline": fieldEqual(
      candidate.financing.commitmentDeadline,
      reference.financing.commitmentDeadline,
    )
      ? 1
      : 0,
    "closing.onOrAbout": fieldEqual(
      candidate.closing.onOrAbout,
      reference.closing.onOrAbout,
    )
      ? 1
      : 0,
    "closing.outsideDate": fieldEqual(
      candidate.closing.outsideDate,
      reference.closing.outsideDate,
    )
      ? 1
      : 0,
    contingencies: fieldEqual(candidate.contingencies, reference.contingencies)
      ? 1
      : 0,
    condoRider: fieldEqual(candidate.condoRider, reference.condoRider) ? 1 : 0,
    inclusionsNotes: fieldEqual(candidate.inclusionsNotes, reference.inclusionsNotes)
      ? 1
      : 0,
    exclusionsNotes: fieldEqual(candidate.exclusionsNotes, reference.exclusionsNotes)
      ? 1
      : 0,
  };
}

export const EXTRACTION_SCORE_FIELDS = [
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
] as const;

export function extractionUserPrompt(text: string): string {
  return `Contract text:\n\n${text.slice(0, 40000)}`;
}
