import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";

/** The "as of" date form of a report page: a GET form, so the date stays in the URL. */
export function AsOfForm({ path, asOf, today }: { path: string; asOf: string; today: string }) {
  return (
    <form className="flex items-end gap-2">
      <label className="space-y-1.5">
        <span className="block text-label text-ink-muted">As of the start of</span>
        <Input type="date" name="asOf" defaultValue={asOf} required className="w-44" />
      </label>
      <Button type="submit" variant="outline">
        Show
      </Button>
      {asOf !== today && (
        <Button asChild variant="ghost">
          <Link href={`${path}?asOf=${today}`}>Today</Link>
        </Button>
      )}
    </form>
  );
}

/** The quarter starts inside the book, one click each, and why the page did not open on today (reportDates). */
export function AsOfPresets({ path, asOf, today, presets, picked }: { path: string; asOf: string; today: string; presets: string[]; picked: boolean }) {
  if (presets.length === 0 && picked) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      {presets.length > 0 && (
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="text-ink-muted">Quarter starts:</span>
          {presets.map((date) => (
            <Link
              key={date}
              href={`${path}?asOf=${date}`}
              aria-current={date === asOf ? "true" : undefined}
              className={cn(
                "rounded-sm border px-2 py-0.5 font-mono text-xs",
                date === asOf ? "border-brand bg-brand text-white" : "border-line-strong text-ink hover:border-brand hover:text-brand",
              )}
            >
              {formatDate(date)}
            </Link>
          ))}
        </span>
      )}
      {!picked && asOf !== today && (
        <span className="text-ink-muted">
          Today, {formatDate(today)}, is {today < asOf ? "before every term starts" : "after every term ended"}, so the report opens on {formatDate(asOf)}.
        </span>
      )}
    </div>
  );
}
