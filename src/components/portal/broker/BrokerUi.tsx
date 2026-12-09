import Link from "next/link";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/format";

/** Page title matching Services / Documents / buyer-seller portal pages. */
export function BrokerPageHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="font-sans text-2xl font-semibold tracking-tight text-forest">
          {title}
        </h1>
        {subtitle ? (
          <div className="mt-1.5 max-w-2xl text-sm leading-6 text-muted">{subtitle}</div>
        ) : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

/** Forest “next step” panel — same language as buyer/seller home. */
export function BrokerHeroPanel({
  eyebrow = "Your next step",
  title,
  body,
  cta,
  idle = false,
}: {
  eyebrow?: string;
  title: string;
  body?: string;
  cta?: { label: string; href: string };
  idle?: boolean;
}) {
  return (
    <section className="rounded-2xl border border-forest bg-forest px-5 py-5 text-cream sm:px-6">
      <p className="text-xs font-medium text-lime">{idle ? "Status" : eyebrow}</p>
      <h2 className="mt-2 font-sans text-2xl font-semibold tracking-tight sm:text-3xl">
        {title}
      </h2>
      {body ? (
        <p className="mt-2 max-w-xl text-sm leading-6 text-cream/85">{body}</p>
      ) : null}
      {cta ? (
        <Button
          variant="lime"
          href={cta.href}
          className="mt-4 rounded-full px-5"
        >
          {cta.label}
        </Button>
      ) : null}
    </section>
  );
}

export function BrokerSection({
  title,
  description,
  action,
  children,
  className,
}: {
  title?: string;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("space-y-3", className)}>
      {title || action ? (
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="min-w-0">
            {title ? (
              <h2 className="text-sm font-semibold text-forest">{title}</h2>
            ) : null}
            {description ? (
              <p className="mt-0.5 text-sm leading-6 text-muted">{description}</p>
            ) : null}
          </div>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function BrokerCard({
  children,
  className,
  padded = true,
}: {
  children: ReactNode;
  className?: string;
  padded?: boolean;
}) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-2xl border border-line bg-white",
        padded && "p-5",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function BrokerStatCard({
  label,
  value,
  detail,
  href,
  hrefLabel,
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  href?: string;
  hrefLabel?: string;
}) {
  return (
    <article className="flex flex-col rounded-2xl border border-line bg-white p-5">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="mt-2 font-sans text-3xl font-semibold tracking-tight text-forest tabular-nums">
        {value}
      </p>
      {detail ? <div className="mt-2 text-sm text-muted">{detail}</div> : null}
      {href ? (
        <Link
          href={href}
          className="mt-auto pt-3 text-sm font-medium text-forest underline-offset-2 hover:underline"
        >
          {hrefLabel ?? "Open"}
        </Link>
      ) : null}
    </article>
  );
}

export function BrokerListRow({
  title,
  detail,
  href,
  badge,
  trailing,
}: {
  title: string;
  detail?: ReactNode;
  href?: string;
  badge?: ReactNode;
  trailing?: ReactNode;
}) {
  const body = (
    <>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium text-forest">{title}</p>
          {badge}
        </div>
        {detail ? (
          <p className="mt-0.5 text-xs leading-5 text-muted">{detail}</p>
        ) : null}
      </div>
      {trailing}
    </>
  );

  if (href) {
    return (
      <Link
        href={href}
        className="flex items-center justify-between gap-3 rounded-xl border border-line bg-white px-3.5 py-2.5 transition hover:bg-warm/60"
      >
        {body}
      </Link>
    );
  }

  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-white px-3.5 py-2.5">
      {body}
    </div>
  );
}

export function BrokerStateBadge({ state }: { state: string }) {
  const label = state.replaceAll("_", " ");
  const tone =
    state === "POST_CLOSE" || state === "CLOSING"
      ? ("lime" as const)
      : state === "FELL_THROUGH"
        ? ("neutral" as const)
        : ("dark" as const);
  return <Badge tone={tone}>{label}</Badge>;
}

export function BrokerEmpty({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-line bg-white px-5 py-8 text-center text-sm text-muted">
      {children}
    </div>
  );
}
