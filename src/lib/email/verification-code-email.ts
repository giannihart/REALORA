/** Branded HTML + plain-text for the 6-digit auth verification email. */

const FOREST = "#102c25";
const FOREST_DEEP = "#0b1f1a";
const MUTED = "#6b7a74";
const LINE = "#E4DDD2";
const WHITE = "#ffffff";
const CREAM = "#f7f3ee";

/** Same stack as layout.tsx / globals.css `--font-plus-jakarta` (page headers). */
const FONT_SANS =
  "'Plus Jakarta Sans', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Helvetica, Arial, sans-serif";

const FONT_HREF =
  "https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap";

export const VERIFICATION_LOGO_CID = "realora-logo";

function appHostname(): string {
  const raw =
    process.env.NEXT_PUBLIC_SITE_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "") ||
    "https://realora.dev";
  try {
    return new URL(raw).hostname;
  } catch {
    return "realora.dev";
  }
}

function appOrigin(): string {
  const host = appHostname();
  if (host === "localhost" || host.startsWith("127.")) return "https://realora.dev";
  return `https://${host}`;
}

export function verificationCodeEmail(code: string): {
  subject: string;
  text: string;
  html: string;
  headers: Record<string, string>;
} {
  const digits = code.replace(/\D/g, "").padStart(6, "0").slice(0, 6);
  const host = appHostname() === "localhost" ? "realora.dev" : appHostname();
  const origin = appOrigin();

  const digitCells = digits
    .split("")
    .map(
      (d) => `
        <td align="center" valign="middle" bgcolor="${WHITE}" class="digit-cell" style="width:40px;height:48px;border:1px solid ${LINE};border-radius:12px;background-color:${WHITE};font-family:${FONT_SANS};font-size:22px;font-weight:500;letter-spacing:0.04em;color:${FOREST};">
          <span class="digit" style="color:${FOREST};">${d}</span>
        </td>`,
    )
    .join(`
        <td style="width:8px;font-size:0;line-height:0;">&nbsp;</td>`);

  const subject = `Your Realora code is ${digits}`;
  // Contiguous code + "verification code" phrasing helps Gmail Copy code.
  // Final `@host #code` line is the origin-bound format Apple Mail / Safari use for autofill.
  const text = [
    `Your verification code is ${digits}.`,
    "",
    "Use this code to finish signing in to Realora. It expires in 10 minutes.",
    "",
    "If this wasn't you, someone may have access to your account. Change your password now and contact support@realora.com.",
    "",
    `@${host} #${digits}`,
  ].join("\n");

  const html = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" style="color-scheme:light only;supported-color-schemes:light only;font-family:${FONT_SANS};">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="light only" />
  <meta name="supported-color-schemes" content="light only" />
  <title>${subject}</title>
  <!--[if !mso]><!-->
  <link href="${FONT_HREF}" rel="stylesheet" type="text/css" />
  <!--<![endif]-->
  <style type="text/css">
    @import url('${FONT_HREF}');
    :root {
      color-scheme: light only;
      supported-color-schemes: light only;
    }
    html, body, table, td, p, a, span {
      font-family: ${FONT_SANS} !important;
    }
    /* Keep brand colors when Apple Mail / iOS try to invert for dark mode. */
    @media (prefers-color-scheme: dark) {
      .email-bg { background-color: ${CREAM} !important; }
      .card { background-color: ${WHITE} !important; border-color: ${LINE} !important; }
      .header { background-color: ${FOREST_DEEP} !important; }
      .body-cell { background-color: ${WHITE} !important; }
      .footer-cell { background-color: ${WHITE} !important; border-top-color: ${LINE} !important; }
      .title { color: ${FOREST} !important; }
      .copy, .footer-copy { color: ${MUTED} !important; }
      .footer-link { color: ${FOREST} !important; }
      .digit-cell { background-color: ${WHITE} !important; border-color: ${LINE} !important; }
      .digit { color: ${FOREST} !important; -webkit-text-fill-color: ${FOREST} !important; }
    }
    /* Gmail dark-mode attribute hooks */
    [data-ogsc] .email-bg { background-color: ${CREAM} !important; }
    [data-ogsc] .card { background-color: ${WHITE} !important; }
    [data-ogsc] .header { background-color: ${FOREST_DEEP} !important; }
    [data-ogsc] .body-cell, [data-ogsc] .footer-cell { background-color: ${WHITE} !important; }
    [data-ogsc] .title, [data-ogsc] .footer-link, [data-ogsc] .digit { color: ${FOREST} !important; }
    [data-ogsc] .copy, [data-ogsc] .footer-copy { color: ${MUTED} !important; }
    [data-ogsc] .digit-cell { background-color: ${WHITE} !important; border-color: ${LINE} !important; }
  </style>
  <!--[if mso]>
  <style type="text/css">
    body, table, td, p, a, span { font-family: Arial, Helvetica, sans-serif !important; }
  </style>
  <![endif]-->
</head>
<body class="email-bg" bgcolor="${CREAM}" style="margin:0;padding:0;background-color:${CREAM};font-family:${FONT_SANS};-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">
    Your Realora verification code is ${digits}.
  </div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="email-bg" bgcolor="${CREAM}" style="background-color:${CREAM};padding:32px 16px;font-family:${FONT_SANS};">
    <tr>
      <td align="center" style="font-family:${FONT_SANS};">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="card" bgcolor="${WHITE}" style="max-width:480px;background-color:${WHITE};border:1px solid ${LINE};border-radius:24px;overflow:hidden;font-family:${FONT_SANS};">
          <tr>
            <td align="center" class="header" bgcolor="${FOREST_DEEP}" style="background-color:${FOREST_DEEP};padding:24px 32px;text-align:center;">
              <img src="cid:${VERIFICATION_LOGO_CID}" width="150" height="33" alt="Realora" style="display:inline-block;margin:0 auto;border:0;outline:none;text-decoration:none;height:auto;max-width:150px;" />
            </td>
          </tr>
          <tr>
            <td class="body-cell" bgcolor="${WHITE}" style="padding:32px;background-color:${WHITE};font-family:${FONT_SANS};">
              <p class="title" style="margin:0 0 8px;font-family:${FONT_SANS};font-size:30px;line-height:1.15;font-weight:600;letter-spacing:-0.025em;color:${FOREST};">
                Confirm it&apos;s you
              </p>
              <p class="copy" style="margin:0 0 28px;font-family:${FONT_SANS};font-size:15px;line-height:1.55;font-weight:400;color:${MUTED};">
                Use this code to finish signing in to Realora. It expires in 10 minutes.
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:0 auto;font-family:${FONT_SANS};">
                <tr>
                  ${digitCells}
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td class="footer-cell" bgcolor="${WHITE}" style="padding:18px 32px 28px;border-top:1px solid ${LINE};background-color:${WHITE};font-family:${FONT_SANS};">
              <p class="footer-copy" style="margin:0;font-family:${FONT_SANS};font-size:12px;line-height:1.5;font-weight:400;color:${MUTED};">
                If this wasn&apos;t you, someone may have access to your account. Change your password now and contact <a class="footer-link" href="mailto:support@realora.com" style="font-family:${FONT_SANS};color:${FOREST};text-decoration:underline;">support@realora.com</a>.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const headers = {
    // Emerging machine-readable OTP header (clients that understand it).
    "OTP-Token": `"${digits}"; origin="${origin}"`,
    "One-Time-Code": `code=${digits}; origin=${host}`,
  };

  return { subject, text, html, headers };
}
