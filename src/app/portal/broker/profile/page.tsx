import { PortalProfileView } from "@/components/portal/PortalProfileView";

export const metadata = { title: "Profile" };

export default function Page() {
  // Broker layout already wraps PortalShell via BrokerFrame.
  return <PortalProfileView role="broker" />;
}
