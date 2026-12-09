import { listDealProposalsAction } from "@/lib/actions/deal-coordinator";
import { getDealSupervisionAction } from "@/lib/actions/broker";
import { DealFileClient } from "./DealFileClient";

export default async function BrokerDealFilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [result, proposals] = await Promise.all([
    getDealSupervisionAction(id),
    listDealProposalsAction(id),
  ]);
  if (!result.ok) return <p className="text-sm text-muted">{result.message}</p>;
  return (
    <DealFileClient
      file={result.data}
      proposals={proposals.ok ? proposals.data : []}
    />
  );
}
