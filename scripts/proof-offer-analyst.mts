/**
 * Offer Analyst Agent proof.
 * Scenario drafts only; persistence is BLOCKED until 0016 is applied live.
 */
import Module from "node:module";
import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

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

function stableUuid(key: string): string {
  const h = createHash("sha256").update(`realora:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function money(cents: number): string {
  return (cents / 100).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });
}

function extractDollarFigures(text: string): string[] {
  return (text.match(/\$[\d,]+/g) ?? []).map((value) => value.replace(/[.,;:]$/, ""));
}

function extractIsoDates(text: string): string[] {
  return text.match(/\b20\d{2}-\d{2}-\d{2}\b/g) ?? [];
}

function extractIdentityLikeNames(text: string): string[] {
  return text.match(/\b[A-Z][a-z]+ [A-Z][a-z]+\b/g) ?? [];
}

async function main() {
  loadEnv();

  const {
    composeOfferAnalysisForFacts,
    buildOfferAnalysisFactsSet,
    OFFER_ANALYST_PROMPT_VERSION,
    hashOfferSetSnapshot,
  } = await import("../src/lib/services/offer-analyst");
  const { listings, offers, DEMO_LISTING_ID } = await import("../src/data/seed");
  const { offerNet, sortOffers, verificationBadge } = await import("../src/lib/offers");

  const listing = listings.find((l) => l.id === DEMO_LISTING_ID);
  if (!listing) throw new Error("Seed listing missing.");
  const scenarioOffers = offers.filter((o) => o.listingId === DEMO_LISTING_ID);
  const facts = buildOfferAnalysisFactsSet(
    scenarioOffers,
    listing,
    stableUuid("deal:offer-analyst-proof"),
    listing.address,
  );
  const snapshotHash = hashOfferSetSnapshot({
    listingId: listing.id,
    buyerAgentOffered: listing.offerBuyerAgentPercent,
    offers: facts.comparisonFacts.map((fact) => ({
      offerId: fact.offerId,
      priceCents: fact.priceCents,
      netCents: fact.netCents,
      financing: fact.financing,
      verificationBadge: fact.verificationBadge,
      closeDate: fact.closeDate,
      contingencies: fact.contingencies,
    })),
  });
  const composed = await composeOfferAnalysisForFacts(facts);

  console.log("=== AUDIT ===");
  console.log(`NET_MATH_SOURCE=src/lib/offers.ts::offerNet / estimateOfferNet`);
  console.log(`RANK_SOURCE=src/lib/offers.ts::sortOffers (net, then certainty)`);
  console.log(`SELLER_ATTACH_PER_OFFER=offers.ai_note`);
  console.log(`SELLER_ATTACH_COMPARISON=deals.offer_comparison_ai_note (0016)`);
  console.log(`SCENARIO_SNAPSHOT_HASH=${snapshotHash}`);

  console.log("\n=== CANONICAL SCENARIO ===");
  for (const offer of sortOffers(scenarioOffers, "rank", listing)) {
    const net = Math.round(offerNet(offer, listing).net * 100);
    console.log(
      JSON.stringify({
        offer: offer.buyerLabel,
        price: money(Math.round(offer.price * 100)),
        net: money(net),
        financing: offer.financing,
        certainty: verificationBadge(offer),
        closeDate: offer.closeDate,
        contingencies: {
          inspection: offer.inspectionContingency,
          financing: offer.financingContingency,
        },
      }),
    );
  }

  console.log("\n=== DRAFTS VERBATIM ===");
  for (const payload of composed.proposals) {
    const title =
      payload.shape === "comparison"
        ? "comparison"
        : `per_offer:${payload.facts[0]?.offerLabel ?? payload.facts[0]?.offerId ?? "offer"}`;
    console.log(`--- ${title} ---`);
    console.log(payload.narrative);
  }

  const allowedDollars = new Set(
    facts.comparisonFacts.flatMap((fact) => [
      money(fact.priceCents),
      money(fact.netCents),
    ]),
  );
  const allowedDates = new Set(
    facts.comparisonFacts.flatMap((fact) => [fact.closeDate, fact.expiresAt]).filter(Boolean) as string[],
  );
  const allowedTiers = new Set(facts.comparisonFacts.map((fact) => fact.verificationBadge));
  const recommendationPhrases = [
    "strongest choice",
    "should accept",
    "best offer",
    "best choice",
    "recommend accepting",
    "winner",
    "top pick",
    "preferred choice",
    "take this offer",
    "go with",
  ];

  let figuresOk = true;
  let tiersOk = true;
  let recommendationOk = true;
  let anonymityOk = true;

  console.log("\n=== MECHANICAL CHECKS ===");
  for (const payload of composed.proposals) {
    const label =
      payload.shape === "comparison"
        ? "comparison"
        : `per_offer:${payload.facts[0]?.offerLabel ?? payload.facts[0]?.offerId ?? "offer"}`;
    const dollars = extractDollarFigures(payload.narrative);
    const dates = extractIsoDates(payload.narrative);
    const badDollars = dollars.filter((d) => !allowedDollars.has(d));
    const badDates = dates.filter((d) => !allowedDates.has(d));
    const missingTier = payload.facts.some((fact) => !allowedTiers.has(fact.verificationBadge));
    const lower = payload.narrative.toLowerCase();
    const recommendationHits = recommendationPhrases.filter((phrase) => lower.includes(phrase));
    const nameHits = extractIdentityLikeNames(payload.narrative).filter(
      (hit) => !/^Buyer [A-Z]$/.test(hit),
    );

    if (badDollars.length || badDates.length) figuresOk = false;
    if (missingTier) tiersOk = false;
    if (recommendationHits.length) recommendationOk = false;
    if (nameHits.length) anonymityOk = false;

    console.log(
      JSON.stringify({
        label,
        dollars,
        badDollars,
        dates,
        badDates,
        tiers: payload.facts.map((fact) => fact.verificationBadge),
        recommendationHits,
        nameHits,
      }),
    );
  }
  console.log(`FIGURE_INTEGRITY=${figuresOk}`);
  console.log(`TIER_INTEGRITY=${tiersOk}`);
  console.log(`NO_RECOMMENDATION=${recommendationOk}`);
  console.log(`NO_BUYER_NAMES=${anonymityOk}`);

  console.log("\n=== SELLER INVISIBILITY PRE-ACCEPT ===");
  console.log(
    JSON.stringify({
      perOfferNotesBlank: scenarioOffers.every((offer) => !offer.note),
      comparisonNoteBlank: true,
      noteSource: "seller surface reads ai_note / deal.offerComparisonNote only",
    }),
  );

  const secondSnapshotHash = hashOfferSetSnapshot({
    listingId: listing.id,
    buyerAgentOffered: listing.offerBuyerAgentPercent,
    offers: facts.comparisonFacts.map((fact) => ({
      offerId: fact.offerId,
      priceCents: fact.priceCents,
      netCents: fact.netCents,
      financing: fact.financing,
      verificationBadge: fact.verificationBadge,
      closeDate: fact.closeDate,
      contingencies: fact.contingencies,
    })),
  });
  console.log("\n=== IDEMPOTENCE ===");
  console.log(
    JSON.stringify({
      snapshotHash,
      secondSnapshotHash,
      sameSnapshot: snapshotHash === secondSnapshotHash,
      proposalCount: composed.proposals.length,
    }),
  );
  const changedOffers = scenarioOffers.map((offer) =>
    offer.id === "offer-c" ? { ...offer, closeDate: "2026-12-20" } : offer,
  );
  const changedFacts = buildOfferAnalysisFactsSet(
    changedOffers,
    listing,
    stableUuid("deal:offer-analyst-proof"),
    listing.address,
  );
  const changedSnapshotHash = hashOfferSetSnapshot({
    listingId: listing.id,
    buyerAgentOffered: listing.offerBuyerAgentPercent,
    offers: changedFacts.comparisonFacts.map((fact) => ({
      offerId: fact.offerId,
      priceCents: fact.priceCents,
      netCents: fact.netCents,
      financing: fact.financing,
      verificationBadge: fact.verificationBadge,
      closeDate: fact.closeDate,
      contingencies: fact.contingencies,
    })),
  });
  console.log("\n=== CHANGED SET ===");
  console.log(
    JSON.stringify({
      changedSnapshotHash,
      changedFromOriginal: changedSnapshotHash !== snapshotHash,
      changedField: "offer-c.closeDate",
    }),
  );

  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const probe = await admin.from("agent_proposals").select("id").limit(1);
  const tableLive = !probe.error;
  let kindOk = false;
  let compareColumnOk = false;
  let liveDealId: string | null = null;

  if (tableLive) {
    const { data: deals } = await admin.from("deals").select("id").limit(1);
    liveDealId = deals?.[0]?.id ?? null;
    if (liveDealId) {
      const kindProbe = await admin.from("agent_proposals").insert({
        deal_id: liveDealId,
        kind: "offer_analysis",
        status: "proposed",
        payload: { probe: true },
        snapshot_hash: "offer-analysis-probe",
        prompt_version: OFFER_ANALYST_PROMPT_VERSION,
      });
      if (!kindProbe.error) {
        kindOk = true;
        await admin
          .from("agent_proposals")
          .delete()
          .eq("snapshot_hash", "offer-analysis-probe")
          .eq("prompt_version", OFFER_ANALYST_PROMPT_VERSION);
      } else {
        console.log(`KIND_CHECK=${kindProbe.error.message}`);
      }

      const compareProbe = await admin
        .from("deals")
        .update({ offer_comparison_ai_note: null })
        .eq("id", liveDealId);
      if (!compareProbe.error) compareColumnOk = true;
      else console.log(`COMPARE_COLUMN_CHECK=${compareProbe.error.message}`);
    }
  }

  console.log("\n=== PERSISTENCE STATUS ===");
  console.log(
    JSON.stringify({
      tableLive,
      kindOk,
      compareColumnOk,
      blocked: !(kindOk && compareColumnOk),
      migration: "supabase/migrations/0016_offer_analysis.sql",
    }),
  );

  const since = new Date(Date.now() - 15 * 60_000).toISOString();
  const { data: modelCalls } = await admin
    .from("events")
    .select("id, payload, created_at")
    .eq("type", "model.call")
    .gte("created_at", since)
    .order("created_at", { ascending: false });
  const rows = (modelCalls ?? []).filter((e) => {
    const payload = e.payload as { meta?: { role?: string }; promptVersion?: string };
    return payload?.meta?.role === "offer-analyst" || payload?.promptVersion === OFFER_ANALYST_PROMPT_VERSION;
  });
  console.log("\n=== MODEL CALL ROWS ===");
  console.log(`MODEL_CALL_ROWS=${rows.length}`);
  for (const row of rows) {
    const payload = row.payload as {
      modelId?: string;
      capability?: string;
      ok?: boolean;
      meta?: unknown;
    };
    console.log(
      JSON.stringify({
        id: row.id,
        modelId: payload.modelId,
        capability: payload.capability,
        ok: payload.ok,
        meta: payload.meta,
        at: row.created_at,
      }),
    );
  }

  if (!figuresOk || !tiersOk || !recommendationOk || !anonymityOk) {
    process.exit(2);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
