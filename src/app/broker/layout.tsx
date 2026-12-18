import { Activity, ChartColumn, FilePlus2, Files } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { REPORTS } from "@/lib/reports";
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
          { href: REPORTS[0].href, label: "Reports", icon: <ChartColumn />, also: REPORTS.map((r) => r.href) },
          { href: "/broker/integrations", label: "Integration log", icon: <Activity /> },
        ]}
      />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-8">{children}</main>
    </>
  );
}
