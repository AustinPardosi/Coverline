import { AppHeader } from "@/components/AppHeader";
import { requireRole } from "@/server/auth/guards";

export default async function BrokerLayout({ children }: LayoutProps<"/broker">) {
  const session = await requireRole("broker");
  return (
    <>
      <AppHeader
        name={session.name}
        role="Broker"
        links={[
          { href: "/broker", label: "Policies" },
          { href: "/broker/customers/new", label: "New policy" },
          { href: "/broker/integrations", label: "Integration log" },
        ]}
      />
      <main className="mx-auto w-full max-w-6xl flex-1 p-6">{children}</main>
    </>
  );
}
