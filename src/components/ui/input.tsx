import * as React from "react"
import { cn } from "@/lib/utils"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-9 w-full min-w-0 rounded-sm border border-line-strong bg-surface px-3 py-1 text-sm text-ink transition-colors file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-ink-muted/70 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-paper disabled:text-ink-muted aria-invalid:border-status-failed",
        className
      )}
      {...props}
    />
  )
}

export { Input }
