"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Checkbox } from "@/components/ui/Checkbox";
import { DisclosureChevron } from "@/components/ui/DisclosureChevron";
import { RangeSlider } from "@/components/ui/RangeSlider";
import { SmoothCollapse } from "@/components/ui/SmoothCollapse";
import {
  estimateBrokerageFees,
  estimateSellerClosingCosts,
  SELLER_CLOSING_COSTS_FOOTNOTE,
  type ClosingCostLine,
} from "@/data/nyc-closing-costs";
import { cn, formatNumber, formatPrice } from "@/lib/format";

/** Same face + fixed digit width so amounts don’t jump when values change.
 *  `tracking-normal` resets parent `tracking-tight`, which otherwise skews digit widths. */
const CALC_NUM =
  "font-sans tabular-nums tracking-normal [font-feature-settings:'tnum'_1,'lnum'_1]";

function LineList({ lines }: { lines: ClosingCostLine[] }) {
  return (
    <ul className="space-y-1.5">
      {lines.map((line) => (
        <li
          key={line.id}
          className="flex items-baseline justify-between gap-3 text-sm"
        >
          <span className="text-muted">{line.label}</span>
          <span className={cn("shrink-0 text-forest", CALC_NUM)}>
            {line.amount == null ? "—" : formatPrice(line.amount)}
          </span>
        </li>
      ))}
    </ul>
  );
}

function TotalRow({ label, amount, strong }: { label: string; amount: number; strong?: boolean }) {
  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-3 border-t border-line pt-3",
        strong ? "text-base font-semibold" : "text-sm font-medium",
      )}
    >
      <span>{label}</span>
      <span className={cn("shrink-0", CALC_NUM)}>
        {formatPrice(Math.round(amount))}
      </span>
    </div>
  );
}

function RealoraFeeLabel({ plusOne }: { plusOne: boolean }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span
        role="img"
        aria-label="REALORA"
        className="inline-block h-[1.0em] w-[4.05em] shrink-0 translate-y-px bg-current"
        style={{
          maskImage: "url(/realoralogo.svg)",
          WebkitMaskImage: "url(/realoralogo.svg)",
          maskSize: "contain",
          WebkitMaskSize: "contain",
          maskRepeat: "no-repeat",
          WebkitMaskRepeat: "no-repeat",
          maskPosition: "center",
          WebkitMaskPosition: "center",
        }}
      />
      <span>{plusOne ? "2% total" : "1%"}</span>
    </span>
  );
}

function DetailCard({
  label,
  amount,
  open,
  onToggle,
  padClassName,
  children,
}: {
  label: ReactNode;
  amount: number;
  open: boolean;
  onToggle: () => void;
  padClassName: string;
  children: ReactNode;
}) {
  return (
    <div className={cn("rounded-3xl border border-line bg-white", padClassName)}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-start gap-3 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-muted">{label}</span>
          <span
            className={cn("mt-2 block text-2xl font-semibold", CALC_NUM)}
          >
            {formatPrice(Math.round(amount))}
          </span>
        </span>
        <DisclosureChevron open={open} className="mt-1" />
      </button>
      <SmoothCollapse open={open}>
        <div className="mt-3 space-y-3 border-t border-line pt-3">{children}</div>
      </SmoothCollapse>
    </div>
  );
}

export function NetSheetCalculator({
  initialPrice = 4_190_000,
  price: priceProp,
  onPriceChange,
  address = "",
  showPlanCta = false,
  showAskingPrice = true,
  showPlusOne = true,
  showKeepLine = true,
  compact = false,
  className,
}: {
  initialPrice?: number;
  price?: number;
  onPriceChange?: (price: number) => void;
  address?: string;
  showPlanCta?: boolean;
  showAskingPrice?: boolean;
  showPlusOne?: boolean;
  showKeepLine?: boolean;
  compact?: boolean;
  className?: string;
}) {
  const router = useRouter();
  const [internalPrice, setInternalPrice] = useState(initialPrice);
  const [plusOne, setPlusOne] = useState(false);
  const [feesOpen, setFeesOpen] = useState(false);
  const [closingOpen, setClosingOpen] = useState(false);
  const [plusOneDetailsOpen, setPlusOneDetailsOpen] = useState(false);
  const price = priceProp ?? internalPrice;
  const setPrice = (next: number) => {
    if (priceProp === undefined) setInternalPrice(next);
    onPriceChange?.(next);
  };

  const brokerage = useMemo(
    () => estimateBrokerageFees(price, plusOne),
    [price, plusOne],
  );
  const closing = useMemo(() => estimateSellerClosingCosts(price), [price]);
  const traditionalFees = brokerage.traditional.total;
  const realoraFees = brokerage.realora.total;
  const keep = traditionalFees - realoraFees;
  const traditionalNet = price - traditionalFees - closing.total;
  const realoraNet = price - realoraFees - closing.total;

  const comparison = useMemo(
    () => [
      {
        key: "traditional",
        label: "Traditional ~5.5%",
        fees: traditionalFees,
        lines: brokerage.traditional.lines,
        net: traditionalNet,
      },
      {
        key: "realora",
        label: <RealoraFeeLabel plusOne={plusOne} />,
        fees: realoraFees,
        lines: brokerage.realora.lines,
        net: realoraNet,
      },
    ],
    [
      brokerage.traditional.lines,
      brokerage.realora.lines,
      traditionalFees,
      realoraFees,
      traditionalNet,
      realoraNet,
      plusOne,
    ],
  );

  const boxPad = compact ? "p-4" : "p-6";
  const detailed = !compact;

  return (
    <div className={cn("flex h-full flex-col", className)}>
      <div className={cn("space-y-3 rounded-3xl border border-line bg-white", boxPad)}>
        <label className="block">
          <span className="mb-3 block text-sm">
            Estimated sale price{" "}
            <span className={cn("font-semibold text-forest", CALC_NUM)}>
              {formatPrice(price)}
            </span>
          </span>
          <RangeSlider
            min={1_000_000}
            max={10_000_000}
            step={10_000}
            value={price}
            onChange={(e) => setPrice(Number(e.target.value))}
            className="w-full"
          />
        </label>
        {showAskingPrice ? (
          <label className="block text-sm">
            Asking price
            <input
              type="text"
              inputMode="numeric"
              value={price ? `$${formatNumber(price)}` : ""}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, "");
                setPrice(digits ? Number(digits) : 0);
              }}
              className={cn(
                "mt-1 w-full rounded-xl border border-line px-3 py-2",
                CALC_NUM,
              )}
              aria-label="Estimated price"
            />
          </label>
        ) : null}
        {showPlusOne ? (
          <div>
            <div className="flex items-start gap-3">
              <Checkbox
                checked={plusOne}
                onChange={setPlusOne}
                className="min-w-0 flex-1 items-start gap-3"
              >
                <span className="mt-px leading-4">
                  Offer +1% to a buyer&apos;s agent to increase offer volume.
                </span>
              </Checkbox>
              <button
                type="button"
                onClick={() => setPlusOneDetailsOpen((v) => !v)}
                aria-expanded={plusOneDetailsOpen}
                aria-label={
                  plusOneDetailsOpen
                    ? "Hide buyer agent fee details"
                    : "Show buyer agent fee details"
                }
                className="mt-px flex h-4 w-4 shrink-0 items-center justify-center text-muted hover:text-forest"
              >
                <DisclosureChevron open={plusOneDetailsOpen} />
              </button>
            </div>
            <SmoothCollapse open={plusOneDetailsOpen}>
              <div className="ml-7 mt-2 border-t border-line pt-2">
                <p className="text-xs leading-5 text-muted">
                  REALORA still collects 1%. The extra point is optional and goes to
                  the agent who brings the buyer.
                </p>
              </div>
            </SmoothCollapse>
          </div>
        ) : null}
      </div>

      <div className={cn("grid gap-3 md:grid-cols-2", compact ? "mt-3" : "mt-4")}>
        {comparison.map((row) =>
          detailed ? (
            <DetailCard
              key={row.key}
              label={row.label}
              amount={row.fees}
              open={feesOpen}
              onToggle={() => setFeesOpen((v) => !v)}
              padClassName={boxPad}
            >
              <LineList lines={row.lines} />
              <TotalRow label="Fees total" amount={row.fees} />
              <TotalRow label="Estimated net" amount={row.net} strong />
            </DetailCard>
          ) : (
            <div
              key={row.key}
              className={cn("rounded-3xl border border-line bg-white", boxPad)}
            >
              <p className="text-sm text-muted">{row.label}</p>
              <p className={cn("mt-1.5 text-xl font-semibold", CALC_NUM)}>
                {formatPrice(Math.round(row.fees))}
              </p>
            </div>
          ),
        )}
      </div>

      {detailed ? (
        <div className="mt-4">
          <DetailCard
            label="Closing costs (same either path)"
            amount={closing.total}
            open={closingOpen}
            onToggle={() => setClosingOpen((v) => !v)}
            padClassName={boxPad}
          >
            <LineList lines={closing.lines} />
          </DetailCard>
        </div>
      ) : null}

      {showKeepLine ? (
        <p
          className={cn(
            "flex flex-wrap items-baseline gap-x-2 font-medium tracking-tight",
            compact ? "mt-4 text-lg" : "mt-10 text-xl",
          )}
        >
          <span>You keep</span>
          <span
            className={cn(
              "rounded-xl bg-lime px-4 py-1.5 leading-none",
              CALC_NUM,
              compact ? "text-4xl" : "text-5xl",
            )}
          >
            {formatPrice(Math.round(keep))}
          </span>
          <span>more with Realora</span>
        </p>
      ) : null}

      {showPlanCta ? (
        <Button
          className="mt-8"
          onClick={() => {
            const q = new URLSearchParams();
            if (address) q.set("address", address);
            q.set("price", String(price));
            q.set("plusOne", plusOne ? "1" : "0");
            router.push(`/sell?${q.toString()}`);
          }}
        >
          Sell with Realora
        </Button>
      ) : null}

      {detailed ? (
        <div className="mt-6 border-t border-line pt-4">
          <p className="text-xs leading-5 text-muted">
            {SELLER_CLOSING_COSTS_FOOTNOTE}
          </p>
        </div>
      ) : null}
    </div>
  );
}
