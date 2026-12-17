import type { ReactNode } from "react";

/** A titled block of a page: the heading, an optional note or action on the right, then the content. */
export function Section({ title, aside, children }: { title: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-heading">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** What a list or table shows when it has nothing: a 20px icon and a sentence. */
export function EmptyState({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-md border border-dashed border-line-strong/40 bg-surface/60 px-6 py-10 text-center text-sm text-ink-muted [&_svg]:size-5 [&_svg]:stroke-[1.75]">
      {icon}
      {children}
    </div>
  );
}
