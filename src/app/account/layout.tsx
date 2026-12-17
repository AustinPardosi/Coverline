import { AppHeader } from "@/components/AppHeader";
import { requireRole } from "@/server/auth/guards";

export default async function AccountLayout({ children }: LayoutProps<"/account">) {
  const session = await requireRole("policyholder");
  return (
    <>
      <AppHeader name={session.name} role="Policyholder" links={[{ href: "/account", label: "My policies" }]} />
      <main className="mx-auto w-full max-w-4xl flex-1 p-6">{children}</main>
    </>
  );
}
