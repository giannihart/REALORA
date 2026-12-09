import {
  BrokerCard,
  BrokerEmpty,
  BrokerListRow,
  BrokerPageHeader,
  BrokerSection,
  BrokerStatCard,
} from "@/components/portal/broker/BrokerUi";
import { getScorecardAction, type Measured } from "@/lib/actions/scorecard";
import { centsToDollars } from "@/lib/data/map";

function shown(metric: Measured<number>, suffix = "") {
  if ("unmeasured" in metric) return "not yet measured";
  if (suffix === "%") return `${metric.value.toFixed(1)}%`;
  return `${metric.value}${suffix}`;
}

function money(cents: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(centsToDollars(cents));
}

export async function ScorecardView() {
  const result = await getScorecardAction();
  if (!result.ok) return <p className="text-sm text-muted">{result.message}</p>;
  const { listings, deals, portfolio } = result.data;

  return (
    <div className="space-y-5">
      <BrokerPageHeader title="Scorecard" />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <BrokerStatCard label="Closes" value={portfolio.closes} />
        <BrokerStatCard label="Gross fees" value={money(portfolio.grossFeesCents)} />
        <BrokerStatCard
          label="Avg days to close"
          value={shown(portfolio.averageDaysToClose)}
        />
        <BrokerStatCard
          label="Consent rate"
          value={shown(
            "unmeasured" in portfolio.consentRate
              ? portfolio.consentRate
              : { value: portfolio.consentRate.value * 100 },
            "%",
          )}
        />
      </div>

      <BrokerSection title="Per listing">
        {listings.length === 0 ? (
          <BrokerEmpty>No listing metrics yet.</BrokerEmpty>
        ) : (
          <BrokerCard padded={false}>
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-xs font-medium text-muted">
                    <th className="px-4 py-3 pr-4 font-medium">Address</th>
                    <th className="px-4 py-3 pr-4 font-medium">Intake→live</th>
                    <th className="px-4 py-3 pr-4 font-medium">Live→close</th>
                    <th className="px-4 py-3 pr-4 font-medium">Offers</th>
                    <th className="px-4 py-3 pr-4 font-medium">Win vs list</th>
                    <th className="px-4 py-3 pr-4 font-medium">Media / campaign</th>
                  </tr>
                </thead>
                <tbody>
                  {listings.map((row) => (
                    <tr key={row.listingId} className="border-t border-line">
                      <td className="px-4 py-3 pr-4 font-medium text-forest">
                        {row.address}
                      </td>
                      <td className="px-4 py-3 pr-4 text-muted">
                        {shown(row.daysIntakeToLive, "d")}
                      </td>
                      <td className="px-4 py-3 pr-4 text-muted">
                        {shown(row.daysLiveToClose, "d")}
                      </td>
                      <td className="px-4 py-3 pr-4 text-muted">
                        {row.offerCount}{" "}
                        <span className="text-muted/80">(depth {row.offerDepth})</span>
                      </td>
                      <td className="px-4 py-3 pr-4 text-muted">
                        {shown(row.winningVsListPct, "%")}
                      </td>
                      <td className="px-4 py-3 pr-4 text-muted">
                        {money(row.mediaCostCents)} / {money(row.campaignCostCents)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </BrokerCard>
        )}
      </BrokerSection>

      <BrokerSection title="Per deal activity">
        {deals.length === 0 ? (
          <BrokerEmpty>No deal activity yet.</BrokerEmpty>
        ) : (
          <ul className="space-y-1.5">
            {deals.map((row) => (
              <li key={row.dealId}>
                <BrokerListRow
                  title={row.address}
                  detail={`${row.activityEvents} events · ${row.activityTasks} tasks`}
                />
              </li>
            ))}
          </ul>
        )}
      </BrokerSection>
    </div>
  );
}
