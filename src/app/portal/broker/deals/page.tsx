import {
  BrokerEmpty,
  BrokerListRow,
  BrokerPageHeader,
  BrokerStateBadge,
} from "@/components/portal/broker/BrokerUi";
import { listBrokerDealsAction } from "@/lib/actions/broker";

export default async function BrokerDealsPage() {
  const result = await listBrokerDealsAction();
  if (!result.ok) return <p className="text-sm text-muted">{result.message}</p>;

  return (
    <div className="space-y-5">
      <BrokerPageHeader title="Deals" />

      {result.data.length === 0 ? (
        <BrokerEmpty>No deals yet.</BrokerEmpty>
      ) : (
        <ul className="space-y-1.5">
          {result.data.map((deal) => (
            <li key={deal.id}>
              <BrokerListRow
                title={deal.address}
                href={`/portal/broker/deals/${deal.id}`}
                badge={<BrokerStateBadge state={deal.state} />}
                detail={deal.paused ? "Paused" : undefined}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
