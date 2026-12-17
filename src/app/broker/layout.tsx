import { Activity, FilePlus2, Files, HandCoins, PiggyBank, Scale } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { requireRole } from "@/server/auth/guards";

export default async function BrokerLayout({ children }: LayoutProps<"/broker">) {
  const session = await requireRole("broker");
  return (
    <>
      <AppHeader
        name={session.name}
        role="Broker"
        width="max-w-7xl"
        links={[
          { href: "/broker", label: "Policies", icon: <Files /> },
          { href: "/broker/customers/new", label: "New policy", icon: <FilePlus2 /> },
          { href: "/broker/earned-premium", label: "Earned premium", icon: <PiggyBank /> },
          { href: "/broker/commissions", label: "Commissions", icon: <HandCoins /> },
          { href: "/broker/reconciliation", label: "Reconciliation", icon: <Scale /> },
          { href: "/broker/integrations", label: "Integration log", icon: <Activity /> },
        ]}
      />
      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8">{children}</main>
    </>
  );
}
