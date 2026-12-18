import * as React from "react"
import { ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"

/** A native select dressed like Input: same height, border and padding, with our own chevron instead of the browser's. */
function Select({ className, children, size = "default", ...props }: Omit<React.ComponentProps<"select">, "size"> & { size?: "default" | "sm" }) {
  return (
    <span data-slot="select-wrapper" className={cn("relative inline-flex", className)}>
      <select
        data-slot="select"
        className={cn(
          "w-full min-w-0 cursor-pointer appearance-none truncate rounded-sm border border-line-strong bg-surface pr-8 text-sm text-ink transition-colors hover:border-ink-muted/60 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-paper disabled:text-ink-muted",
          size === "sm" ? "h-8 pl-2.5" : "h-9 pl-3"
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown aria-hidden strokeWidth={1.75} className="pointer-events-none absolute top-1/2 right-2.5 size-4 -translate-y-1/2 text-ink-muted" />
    </span>
  )
}

export { Select }
