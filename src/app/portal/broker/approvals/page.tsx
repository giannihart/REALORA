import { PreapprovalConfirmQueue } from "@/components/portal/PreapprovalConfirmQueue";
import {
  BrokerPageHeader,
  BrokerSection,
} from "@/components/portal/broker/BrokerUi";
import { getApprovalsQueueAction, listAssignableUsersAction } from "@/lib/actions/broker";
import { ApprovalsClient } from "./ApprovalsClient";

export default async function BrokerApprovalsPage() {
  const [queue, users] = await Promise.all([
    getApprovalsQueueAction(),
    listAssignableUsersAction(),
  ]);
  if (!queue.ok) return <p className="text-sm text-muted">{queue.message}</p>;

  return (
    <div className="space-y-5">
      <BrokerPageHeader title="Approvals" />

      <BrokerSection
        title="Pre-approval letters"
        description="Record the approved amount, lender, and date from the letter. This flips the buyer's number platform-wide. It does not write cash funds_status."
      >
        <PreapprovalConfirmQueue />
      </BrokerSection>

      <BrokerSection
        title="Supervision packets"
        description="Approve, reject, or request changes — with a note on the record."
      >
        <ApprovalsClient packets={queue.data} users={users.ok ? users.data : []} />
      </BrokerSection>
    </div>
  );
}
