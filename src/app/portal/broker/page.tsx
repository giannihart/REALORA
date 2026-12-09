import Link from "next/link";
import { BrokerCopilotPanel } from "@/components/portal/BrokerCopilotPanel";
import {
  BrokerEmpty,
  BrokerHeroPanel,
  BrokerListRow,
  BrokerPageHeader,
  BrokerSection,
  BrokerStatCard,
  BrokerStateBadge,
} from "@/components/portal/broker/BrokerUi";
import { getBrokerOverviewAction } from "@/lib/actions/broker";
import { listBrokerCopilotProposalsAction } from "@/lib/actions/broker-copilot";
import { centsToDollars } from "@/lib/data/map";

function money(cents: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(centsToDollars(cents));
}

export default async function BrokerOverviewPage() {
  const [result, proposalsRes] = await Promise.all([
    getBrokerOverviewAction(),
    listBrokerCopilotProposalsAction(),
  ]);
  if (!result.ok) {
    return <p className="text-sm text-muted">{result.message}</p>;
  }
  const data = result.data;
  const proposals = proposalsRes.ok ? proposalsRes.data : [];
  const pending = data.pendingApprovals;
  const stalledCount = data.stalled.length;

  return (
    <div className="space-y-5">
      <BrokerPageHeader title="Overview" />

      {data.production && data.identity.placeholder ? (
        <div className="rounded-2xl border border-[#f0c9c9] bg-[#fdf2f2] px-4 py-3 text-sm text-[#9b2c2c]">
          Brokerage identity is still a placeholder ({data.identity.legalName}, license{" "}
          {data.identity.licenseNumber}). Enter the legal name and license before go-live.
        </div>
      ) : null}

      {pending > 0 ? (
        <BrokerHeroPanel
          title={
            pending === 1
              ? "One approval needs you"
              : `${pending} approvals need you`
          }
          body="Review supervision packets and pre-approval letters before deals move forward."
          cta={{ label: "Open approvals", href: "/portal/broker/approvals" }}
        />
      ) : stalledCount > 0 ? (
        <BrokerHeroPanel
          title={
            stalledCount === 1
              ? "One deal looks stalled"
              : `${stalledCount} deals look stalled`
          }
          body="Open the deal file, check the last event, and decide whether to nudge or pause."
          cta={{ label: "Review deals", href: "/portal/broker/deals" }}
        />
      ) : (
        <BrokerHeroPanel
          idle
          title="You're all up to date"
          body="Nothing in the queue right now. Draft a supervision digest when you want a fresh pass over the book."
          cta={{ label: "Open deals", href: "/portal/broker/deals" }}
        />
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <BrokerStatCard
          label="Pending approvals"
          value={pending}
          href="/portal/broker/approvals"
          hrefLabel="Open queue"
        />
        <BrokerStatCard
          label="Stalled deals"
          value={stalledCount}
          href="/portal/broker/deals"
          hrefLabel="Browse deals"
        />
        <BrokerStatCard
          label="Fee pipeline"
          value={money(data.feePipeline.projected)}
          detail={
            <ul className="space-y-0.5">
              <li>Invoiced {money(data.feePipeline.invoiced)}</li>
              <li>Disbursed {money(data.feePipeline.disbursed)}</li>
            </ul>
          }
        />
      </div>

      <BrokerCopilotPanel initialRows={proposals} />

      <BrokerSection title="Deals by state">
        {data.byState.length === 0 ? (
          <BrokerEmpty>No open deals on the book.</BrokerEmpty>
        ) : (
          <ul className="space-y-4">
            {data.byState.map((group) => (
              <li key={group.state} className="space-y-1.5">
                <div className="flex items-center gap-2 px-0.5">
                  <BrokerStateBadge state={group.state} />
                  <span className="text-xs text-muted tabular-nums">{group.count}</span>
                </div>
                <ul className="space-y-1.5">
                  {group.deals.map((deal) => (
                    <li key={deal.id}>
                      <BrokerListRow
                        title={deal.address}
                        href={`/portal/broker/deals/${deal.id}`}
                        detail={deal.state.replaceAll("_", " ")}
                      />
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
      </BrokerSection>

      {data.stalled.length ? (
        <BrokerSection
          title="Stalled"
          description="Little or no recent activity — worth a look."
        >
          <ul className="space-y-1.5">
            {data.stalled.map((deal) => (
              <li key={deal.id}>
                <BrokerListRow
                  title={deal.address}
                  href={`/portal/broker/deals/${deal.id}`}
                  badge={<BrokerStateBadge state={deal.state} />}
                  detail={`Last event ${deal.lastEventAt ?? "never"}`}
                />
              </li>
            ))}
          </ul>
        </BrokerSection>
      ) : null}

      <p className="text-center text-xs text-muted">
        Need the full book?{" "}
        <Link
          href="/portal/broker/deals"
          className="font-medium text-forest underline-offset-2 hover:underline"
        >
          View all deals
        </Link>
      </p>
    </div>
  );
}
