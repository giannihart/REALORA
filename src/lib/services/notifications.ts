import "server-only";
import { Resend } from "resend";
import { createClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/database.types";
import { publicSupabaseUrl } from "@/lib/supabase/env";
import { renderNotification, type TemplateKey } from "@/lib/templates/notifications";
import { birdConfigured, resendConfigured } from "@/lib/site";

type Admin = ReturnType<typeof adminClient>;

function adminClient() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("Missing SUPABASE_SERVICE_ROLE_KEY");
  return createClient<Database>(publicSupabaseUrl(), key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

type Prefs = { email?: boolean; sms?: boolean | "deadline_critical" };

function prefsFrom(raw: unknown): Prefs {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const rec = raw as Record<string, unknown>;
    return {
      email: rec.email !== false,
      sms: rec.sms === true ? true : rec.sms === false ? false : "deadline_critical",
    };
  }
  return { email: true, sms: "deadline_critical" };
}

async function logRow(
  admin: Admin,
  row: Database["public"]["Tables"]["notifications"]["Insert"],
) {
  await admin.from("notifications").insert(row);
}

type EmailAttachment = {
  filename: string;
  content: Buffer;
  contentType?: string;
};

async function sendEmail(
  to: string,
  subject: string,
  body: string,
  attachments?: EmailAttachment[],
): Promise<string | null> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return null;
  const resend = new Resend(key);
  const from = process.env.RESEND_FROM || "REALORA <notifications@realora.dev>";
  const result = await resend.emails.send({
    from,
    to,
    subject,
    text: body,
    ...(attachments?.length
      ? {
          attachments: attachments.map((a) => ({
            filename: a.filename,
            content: a.content,
            contentType: a.contentType,
          })),
        }
      : {}),
  });
  if (result.error) throw new Error(result.error.message);
  return result.data?.id ?? null;
}

/**
 * Direct lender-packet delivery. Returns sent vs prepared (logged-only when
 * Resend is unconfigured). Never claims sent without a provider id.
 */
export async function deliverLenderPacketEmail(input: {
  userId: string;
  to: string;
  subject: string;
  body: string;
  pdfBytes: Uint8Array;
  filename: string;
  packetId: string;
}): Promise<{ status: "sent" | "prepared"; providerId: string | null }> {
  const admin = adminClient();
  const attachment: EmailAttachment = {
    filename: input.filename,
    content: Buffer.from(input.pdfBytes),
    contentType: "application/pdf",
  };

  if (!resendConfigured()) {
    await logRow(admin, {
      user_id: input.userId,
      deal_id: null,
      channel: "email",
      template_key: "lender_packet.introduction",
      payload: {
        packet_id: input.packetId,
        to: input.to,
        subject: input.subject,
        mode: "logged_only",
      } as Json,
      status: "logged_only",
    });
    return { status: "prepared", providerId: null };
  }

  try {
    const providerId = await sendEmail(input.to, input.subject, input.body, [
      attachment,
    ]);
    await logRow(admin, {
      user_id: input.userId,
      deal_id: null,
      channel: "email",
      template_key: "lender_packet.introduction",
      payload: {
        packet_id: input.packetId,
        to: input.to,
        subject: input.subject,
      } as Json,
      status: "sent",
      provider_id: providerId,
    });
    return { status: "sent", providerId };
  } catch (err) {
    await logRow(admin, {
      user_id: input.userId,
      deal_id: null,
      channel: "email",
      template_key: "lender_packet.introduction",
      payload: {
        packet_id: input.packetId,
        to: input.to,
        subject: input.subject,
        error: err instanceof Error ? err.message : "email failed",
      } as Json,
      status: "failed",
    });
    // Soft-fail for the buyer: packet stays prepared (internal failed logged).
    return { status: "prepared", providerId: null };
  }
}

/**
 * Bird platform SMS (new API). Free-text send via official SDK:
 * `bird.sms.send({ to, from, text, category })` → POST /v1/sms/messages.
 * Docs: https://bird.com/docs/guides/sms/sending-sms
 * Auth: workspace API key (`bk_{region}_…`) as Bearer; region from key prefix.
 * Freeform `text` is supported (templates optional). `from` required for free-text.
 */
async function sendSms(to: string, body: string): Promise<string | null> {
  const apiKey = process.env.BIRD_ACCESS_KEY?.trim();
  const from = process.env.BIRD_FROM_NUMBER?.trim();
  if (!apiKey || !from) return null;
  const { BirdClient } = await import("@messagebird/sdk");
  const bird = new BirdClient({ apiKey });
  const msg = await bird.sms.send({
    to,
    from,
    text: body,
    // Deadline / deal notifications are operational, not marketing.
    category: "transactional",
  });
  return msg.id ?? null;
}

export async function notify(
  userId: string | null,
  templateKey: TemplateKey,
  payload: Record<string, unknown>,
  opts: { dealId?: string | null; email?: string; phone?: string } = {},
): Promise<void> {
  try {
    const admin = adminClient();
    let email = opts.email ?? "";
    let phone = opts.phone ?? "";
    let prefs: Prefs = { email: true, sms: "deadline_critical" };
    if (userId) {
      const { data: profile } = await admin
        .from("profiles")
        .select("email, phone, notification_prefs")
        .eq("id", userId)
        .maybeSingle();
      email = email || profile?.email || "";
      phone = phone || profile?.phone || "";
      prefs = prefsFrom(profile?.notification_prefs);
    }
    const rendered = renderNotification(templateKey, payload);
    const wantEmail = prefs.email !== false;
    const wantSms =
      prefs.sms === true || (prefs.sms === "deadline_critical" && rendered.critical);

    if (wantEmail && email && resendConfigured()) {
      try {
        const providerId = await sendEmail(email, rendered.subject, rendered.body);
        await logRow(admin, {
          user_id: userId,
          deal_id: opts.dealId ?? null,
          channel: "email",
          template_key: templateKey,
          payload: payload as Json,
          status: "sent",
          provider_id: providerId,
        });
      } catch (err) {
        await logRow(admin, {
          user_id: userId,
          deal_id: opts.dealId ?? null,
          channel: "email",
          template_key: templateKey,
          payload: { ...payload, error: err instanceof Error ? err.message : "email failed" } as Json,
          status: "failed",
        });
      }
    } else if (wantEmail) {
      await logRow(admin, {
        user_id: userId,
        deal_id: opts.dealId ?? null,
        channel: email ? "email" : "log",
        template_key: templateKey,
        payload: payload as Json,
        status: "logged_only",
      });
    }

    if (wantSms && phone && birdConfigured()) {
      try {
        const providerId = await sendSms(phone, rendered.sms);
        await logRow(admin, {
          user_id: userId,
          deal_id: opts.dealId ?? null,
          channel: "sms",
          template_key: templateKey,
          payload: payload as Json,
          status: "sent",
          provider_id: providerId,
        });
      } catch (err) {
        await logRow(admin, {
          user_id: userId,
          deal_id: opts.dealId ?? null,
          channel: "sms",
          template_key: templateKey,
          payload: { ...payload, error: err instanceof Error ? err.message : "sms failed" } as Json,
          status: "failed",
        });
      }
    } else if (wantSms && rendered.critical) {
      await logRow(admin, {
        user_id: userId,
        deal_id: opts.dealId ?? null,
        channel: phone ? "sms" : "log",
        template_key: templateKey,
        payload: payload as Json,
        status: "logged_only",
      });
    }
  } catch (err) {
    console.error("notify failed", err);
  }
}
