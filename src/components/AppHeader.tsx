import Link from "next/link";
import { Button } from "@/components/ui/button";
import { signOut } from "@/server/actions/authActions";

export function AppHeader({ name, role, links }: { name: string; role: string; links: { href: string; label: string }[] }) {
  return (
    <header className="border-b">
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-6 px-6">
        <Link href={links[0].href} className="font-semibold">
          Coverline
        </Link>
        <nav className="flex gap-4 text-sm text-muted-foreground">
          {links.map((link) => (
            <Link key={link.href} href={link.href} className="hover:text-foreground">
              {link.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3 text-sm">
          <span className="text-muted-foreground">
            {name} · {role}
          </span>
          <form action={signOut}>
            <Button type="submit" variant="ghost" size="sm">
              Sign out
            </Button>
          </form>
        </div>
      </div>
    </header>
  );
}
