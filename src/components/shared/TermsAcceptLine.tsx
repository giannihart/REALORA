import Link from "next/link";

/** Compact accept-terms line under primary cards (auth, portal). */
export function TermsAcceptLine({
  action = "submitting",
}: {
  /** Verb in “By {action}, I accept…” — e.g. signing in, creating an account. */
  action?: string;
}) {
  return (
    <p className="text-sm text-forest">
      By {action}, I accept Realora&apos;s{" "}
      <Link
        href="/terms"
        className="font-medium text-forest underline underline-offset-2 hover:opacity-80"
      >
        terms of use
      </Link>
    </p>
  );
}
