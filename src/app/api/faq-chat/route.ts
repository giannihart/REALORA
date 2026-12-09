import { NextResponse } from "next/server";
import { answerFaqQuestion } from "@/lib/faq-chat/answer";
import { FAQ_QUESTION_MAX_CHARS } from "@/lib/faq-chat/normalize";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const real = request.headers.get("x-real-ip")?.trim();
  if (real) return real;
  return "unknown";
}

/**
 * Public FAQ ask. Match-first; LLM only when needed and under budget.
 * Turnstile would slot here: verify token before answerFaqQuestion when
 * abuse shows up in the model.call / faq_chat_rate logs.
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const question =
    body && typeof body === "object" && typeof (body as { question?: unknown }).question === "string"
      ? (body as { question: string }).question
      : "";
  const honeypot =
    body && typeof body === "object" && typeof (body as { company?: unknown }).company === "string"
      ? (body as { company: string }).company
      : "";
  const formStartedAt =
    body &&
    typeof body === "object" &&
    typeof (body as { formStartedAt?: unknown }).formStartedAt === "number"
      ? (body as { formStartedAt: number }).formStartedAt
      : null;

  if (question.trim().length > FAQ_QUESTION_MAX_CHARS) {
    return NextResponse.json(
      { error: `Keep questions under ${FAQ_QUESTION_MAX_CHARS} characters.` },
      { status: 400 },
    );
  }

  const result = await answerFaqQuestion({
    question,
    ip: clientIp(request),
    honeypot,
    formStartedAt,
  });

  if (!result.ok) {
    const status = result.code === "validation" ? 400 : 429;
    return NextResponse.json(
      { error: result.message, leg: result.leg },
      { status, headers: { "Cache-Control": "no-store" } },
    );
  }

  return NextResponse.json(
    {
      answer: result.answer,
      leg: result.leg,
      cached: result.cached,
      costUsd: result.costUsd,
      modelId: result.modelId,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
