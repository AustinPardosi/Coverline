import { formatDate, shortLimit } from "@/lib/format";

type Coverage = { id: string; name: string; limitLabel: string; effectiveDate: string; endDate: string };

const day = (iso: string) => Date.parse(iso) / 86_400_000; // date strings are UTC days
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * The term as a 12-month track with one marigold bar per live coverage, from its effective date to its end.
 * After a cancellation the days given back show as a dashed outline. Layout only: no money here.
 */
export function CoverageTerm({ termStart, termEnd, coverages, cancelled }: { termStart: string; termEnd: string; coverages: Coverage[]; cancelled: boolean }) {
  const span = day(termEnd) - day(termStart);
  const pct = (iso: string) => ((day(iso) - day(termStart)) / span) * 100;
  const start = new Date(`${termStart}T00:00:00Z`);
  const ticks = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1));
    return { label: MONTHS[d.getUTCMonth()], at: Math.max(0, pct(d.toISOString().slice(0, 10))) };
  });

  return (
    <div className="space-y-2 rounded-md border border-line bg-surface p-4">
      {coverages.map((c) => {
        const left = pct(c.effectiveDate);
        const stretches = coverages.some((o) => o.name === c.name && o.limitLabel !== c.limitLabel); // limits changed mid-term
        const width = pct(c.endDate) - left;
        return (
          <div key={c.id} className="grid items-center gap-x-4 gap-y-1 sm:grid-cols-[11rem_1fr]">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{c.name}</p>
              {stretches && <p className="truncate text-xs text-ink-muted">{shortLimit(c.limitLabel)}</p>}
              <p className="text-xs text-ink-muted">
                {width > 0 ? `${formatDate(c.effectiveDate)} to ${formatDate(c.endDate)}` : "Cancelled before it started"}
              </p>
            </div>
            <div className="relative h-7 overflow-hidden rounded-sm bg-paper">
              {ticks.map((t) => (
                <span key={t.label} aria-hidden className="absolute inset-y-0 border-l border-line/70" style={{ left: `${t.at}%` }} />
              ))}
              {width > 0 && <span className="absolute inset-y-1 rounded-sm bg-marigold" style={{ left: `${left}%`, width: `${width}%` }} />}
              {cancelled && pct(c.endDate) < 100 && (
                <span
                  className="absolute inset-y-1 rounded-sm border border-dashed border-line-strong"
                  style={{ left: `${Math.max(left, pct(c.endDate))}%`, right: 0 }}
                  title="Returned on cancellation"
                />
              )}
            </div>
          </div>
        );
      })}
      <div className="grid gap-x-4 sm:grid-cols-[11rem_1fr]">
        <div className="hidden items-center gap-3 text-xs text-ink-muted sm:flex">
          <span className="flex items-center gap-1.5">
            <i aria-hidden className="h-2 w-3 rounded-[2px] bg-marigold" />
            Covered
          </span>
          {cancelled && (
            <span className="flex items-center gap-1.5">
              <i aria-hidden className="h-2 w-3 rounded-[2px] border border-dashed border-line-strong" />
              Returned
            </span>
          )}
        </div>
        <div className="relative h-4 text-[11px] text-ink-muted">
          {ticks.map((t) => (
            <span key={t.label} className="absolute top-0 pl-1" style={{ left: `${t.at}%` }}>
              {t.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
