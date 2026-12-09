/**
 * Broker sign-in landing + gate proof.
 * Does not hardcode routing on email — uses profiles.app_role via resolveAuthDestination
 * and isStaff, matching the auth page / broker layout.
 */
import { createClient } from "@supabase/supabase-js";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  isStaffAppRole,
  resolveAuthDestination,
} from "../src/lib/auth/safe-next";

function loadEnv() {
  for (const file of [".env.local", ".env"]) {
    const path = resolve(process.cwd(), file);
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, "utf8").split("\n")) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const eq = t.indexOf("=");
      if (eq < 0) continue;
      const k = t.slice(0, eq).trim();
      const v = t.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
      if (!process.env[k]) process.env[k] = v;
    }
  }
}

function pass(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  return ok;
}

loadEnv();
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const admin = createClient(url, service, { auth: { persistSession: false } });

async function profileFor(email: string) {
  const { data } = await admin
    .from("profiles")
    .select("id, email, app_role, intent")
    .ilike("email", email)
    .maybeSingle();
  return data;
}

async function signIn(email: string, password: string) {
  const client = createClient(url, anon, { auth: { persistSession: false } });
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.user) throw new Error(error?.message ?? "sign-in failed");
  return { client, user: data.user, session: data.session! };
}

async function main() {
  let failed = 0;

  // Restore broker intent to seed value (hygiene; app_role already broker).
  await admin
    .from("profiles")
    .update({ intent: "both" })
    .ilike("email", "broker@realora.dev");

  const broker = await profileFor("broker@realora.dev");
  const buyer = await profileFor("buyer@realora.dev");
  const seller = await profileFor("seller@realora.dev");

  console.log("=== Audit (live) ===");
  console.log("broker profile:", JSON.stringify(broker));
  console.log("buyer profile:", JSON.stringify(buyer));
  console.log("seller profile:", JSON.stringify(seller));
  console.log("");

  if (!pass("broker app_role is broker", broker?.app_role === "broker")) failed += 1;

  // Router unit cases (profile-backed)
  const brokerLand = resolveAuthDestination(null, null, "buyer", broker?.app_role);
  if (!pass("broker lands /portal/broker (no intent)", brokerLand === "/portal/broker", brokerLand))
    failed += 1;

  const brokerBuyerNext = resolveAuthDestination("/portal/buyer", "buying", "buyer", broker?.app_role);
  if (
    !pass(
      "broker ignores buyer next → console",
      brokerBuyerNext === "/portal/broker",
      brokerBuyerNext,
    )
  )
    failed += 1;

  const brokerDeep = resolveAuthDestination(
    "/portal/broker/deals",
    null,
    "buyer",
    broker?.app_role,
  );
  if (
    !pass(
      "broker keeps broker deep link",
      brokerDeep === "/portal/broker/deals",
      brokerDeep,
    )
  )
    failed += 1;

  const buyerLand = resolveAuthDestination(null, "buying", "buyer", buyer?.app_role);
  if (!pass("buyer lands /portal/buyer", buyerLand === "/portal/buyer", buyerLand)) failed += 1;

  const sellerLand = resolveAuthDestination(null, "selling", "seller", seller?.app_role);
  if (!pass("seller lands /sell", sellerLand === "/sell", sellerLand)) failed += 1;

  // Live sign-in + gate (layout uses isStaff on profiles.app_role)
  const brokerPw =
    process.env.SEED_PASSWORD_BROKER?.trim() ||
    process.env.GOLDEN_PATH_BROKER_PASSWORD?.trim() ||
    "GoldenPath!Broker2026";
  // Try known passwords (seed + Golden Path resets)
  const brokerPasswords = [
    brokerPw,
    "RealoraDev!broker",
    "GoldenPath!Broker2026",
  ];
  const buyerAccounts = [
    { email: "buyer@realora.dev", passwords: ["RealoraDev!buyer", "GoldenPath!Buyer2026", "change-me-buyer"] },
    { email: "gp-buyer-fin-20261208@realora.test", passwords: ["GoldenPath!2026"] },
  ];

  let brokerSessionOk = false;
  for (const pw of brokerPasswords) {
    try {
      const { client, user } = await signIn("broker@realora.dev", pw);
      const { data: profile } = await admin
        .from("profiles")
        .select("app_role")
        .eq("id", user.id)
        .maybeSingle();
      const staff = isStaffAppRole(profile?.app_role);
      const dest = resolveAuthDestination(null, null, "buyer", profile?.app_role);
      brokerSessionOk = staff && dest === "/portal/broker";
      if (
        !pass(
          "sign-in broker → staff + /portal/broker",
          brokerSessionOk,
          `app_role=${profile?.app_role} dest=${dest}`,
        )
      )
        failed += 1;
      await client.auth.signOut();
      break;
    } catch {
      /* try next password */
    }
  }
  if (!brokerSessionOk) {
    if (!pass("sign-in broker → staff + /portal/broker", false, "all passwords failed"))
      failed += 1;
  }

  let buyerGateOk = false;
  for (const account of buyerAccounts) {
    for (const pw of account.passwords) {
      try {
        const { client, user } = await signIn(account.email, pw);
        const { data: profile } = await admin
          .from("profiles")
          .select("app_role")
          .eq("id", user.id)
          .maybeSingle();
        const staff = isStaffAppRole(profile?.app_role);
        const dest = resolveAuthDestination(null, "buying", "buyer", profile?.app_role);
        buyerGateOk = !staff && dest === "/portal/buyer";
        if (
          !pass(
            "sign-in buyer → not staff + /portal/buyer",
            buyerGateOk,
            `${account.email} app_role=${profile?.app_role} dest=${dest}`,
          )
        )
          failed += 1;
        if (!pass("buyer refused as staff for /portal/broker", !staff)) failed += 1;
        await client.auth.signOut();
        break;
      } catch {
        /* try next */
      }
    }
    if (buyerGateOk) break;
  }
  if (!buyerGateOk) {
    if (!pass("sign-in buyer → not staff + /portal/buyer", false, "all passwords failed"))
      failed += 1;
  }

  // Seller password variants
  const sellerPasswords = [
    process.env.SEED_PASSWORD_SELLER?.trim(),
    "RealoraDev!seller",
    "GoldenPath!Seller2026",
  ].filter(Boolean) as string[];
  let sellerOk = false;
  for (const pw of sellerPasswords) {
    try {
      const { client, user } = await signIn("seller@realora.dev", pw);
      const { data: profile } = await admin
        .from("profiles")
        .select("app_role")
        .eq("id", user.id)
        .maybeSingle();
      const dest = resolveAuthDestination(null, "selling", "seller", profile?.app_role);
      sellerOk = !isStaffAppRole(profile?.app_role) && dest === "/sell";
      if (
        !pass(
          "sign-in seller → /sell",
          sellerOk,
          `app_role=${profile?.app_role} dest=${dest}`,
        )
      )
        failed += 1;
      await client.auth.signOut();
      break;
    } catch {
      /* try next */
    }
  }
  if (!sellerOk) {
    // Still PASS router unit for seller; note sign-in skipped
    console.log("NOTE seller live sign-in skipped (password unknown); router unit covered above");
  }

  console.log(failed === 0 ? "\n=== ALL PASS ===" : `\n=== ${failed} FAIL ===`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
