import { ShieldCheck } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { requireRole } from "@/server/auth/guards";

export default async function AccountLayout({ children }: LayoutProps<"/account">) {
  const session = await requireRole("policyholder");
  return (
    <>
      <AppHeader name={session.name} role="Policyholder" width="max-w-4xl" links={[{ href: "/account", label: "My policies", icon: <ShieldCheck /> }]} />
      <main className="mx-auto w-full max-w-4xl flex-1 px-6 py-8">{children}</main>
    </>
  );
}
