import { NextResponse } from "next/server";
import { resolveAuthDestination } from "@/lib/auth/safe-next";
import { isLocalDataMode } from "@/lib/data/mode";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const nextRaw = searchParams.get("next");
  const intent = searchParams.get("intent");

  if (isLocalDataMode()) {
    const dest = resolveAuthDestination(nextRaw, intent);
    return NextResponse.redirect(`${origin}${dest}`);
  }

  const supabase = await createServerSupabaseClient();
  if (code) {
    await supabase.auth.exchangeCodeForSession(code);
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  let appRole: "user" | "broker" | "admin" | null = null;
  if (user) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("app_role")
      .eq("id", user.id)
      .maybeSingle();
    if (
      profile?.app_role === "broker" ||
      profile?.app_role === "admin" ||
      profile?.app_role === "user"
    ) {
      appRole = profile.app_role;
    }
  }

  const dest = resolveAuthDestination(nextRaw, intent, undefined, appRole);
  return NextResponse.redirect(`${origin}${dest}`);
}
