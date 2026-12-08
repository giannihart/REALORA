export function siteUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "");
  if (explicit) return explicit;
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL.replace(/\/$/, "")}`;
  return "http://localhost:3000";
}

export function resendConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY);
}

export function birdConfigured(): boolean {
  return Boolean(process.env.BIRD_ACCESS_KEY && process.env.BIRD_FROM_NUMBER);
}

export function personaConfigured(): boolean {
  return Boolean(process.env.PERSONA_API_KEY && process.env.PERSONA_TEMPLATE_ID);
}

export function stripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}
