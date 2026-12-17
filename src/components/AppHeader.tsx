"use client";

import { LogOut } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Logo } from "@/components/Logo";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { signOut } from "@/server/actions/authActions";

type NavLink = { href: string; label: string; icon: ReactNode };

export function AppHeader({ name, role, links }: { name: string; role: string; links: NavLink[] }) {
  const pathname = usePathname();
  // The most specific link under the current path is the active one: /broker/integrations is not "Policies".
  const active = links.filter((l) => pathname === l.href || pathname.startsWith(`${l.href}/`)).sort((a, b) => b.href.length - a.href.length)[0];
  const initials = name
    .split(/\s+/)
    .map((word) => word[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <header className="sticky top-0 z-20 border-b border-line bg-surface">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-8 px-6">
        <Link href={links[0].href} className="shrink-0">
          <Logo className="h-6 w-auto" />
        </Link>
        <nav className="flex gap-1 overflow-x-auto">
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              aria-current={link === active ? "page" : undefined}
              className={cn(
                "flex items-center gap-2 rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap text-ink-muted transition-colors hover:bg-paper hover:text-ink [&_svg]:size-4 [&_svg]:stroke-[1.75]",
                link === active && "bg-brand-tint text-brand hover:bg-brand-tint hover:text-brand",
              )}
            >
              {link.icon}
              {link.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-4">
          <span title="Stripe and Mailtrap sandboxes: no real money moves" className="hidden rounded-full bg-marigold px-2.5 py-0.5 text-label text-on-marigold md:inline">
            Test mode
          </span>
          <div className="flex items-center gap-2.5">
            <span aria-hidden className="flex size-8 items-center justify-center rounded-full bg-brand text-xs font-semibold text-on-brand">
              {initials}
            </span>
            <div className="hidden leading-tight lg:block">
              <p className="text-sm font-medium">{name}</p>
              <p className="text-xs text-ink-muted">{role}</p>
            </div>
          </div>
          <form action={signOut}>
            <Button type="submit" variant="ghost" size="sm">
              <LogOut />
              Sign out
            </Button>
          </form>
        </div>
      </div>
    </header>
  );
}
