"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { REPORTS } from "@/lib/reports";
import { cn } from "@/lib/utils";

/** The tab strip above every report. */
export function ReportTabs() {
  const pathname = usePathname();
  return (
    <nav aria-label="Reports" className="flex w-fit max-w-full gap-1 overflow-x-auto rounded-md border border-line bg-surface p-1">
      {REPORTS.map((r) => (
        <Link
          key={r.href}
          href={r.href}
          aria-current={pathname === r.href ? "page" : undefined}
          className={cn(
            "shrink-0 rounded-sm px-3 py-1 text-sm font-medium whitespace-nowrap text-ink-muted transition-colors hover:text-ink",
            pathname === r.href && "bg-brand-tint text-brand hover:text-brand",
          )}
        >
          {r.label}
        </Link>
      ))}
    </nav>
  );
}
