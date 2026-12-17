// Date-only math on 'YYYY-MM-DD' strings, in UTC. Date.UTC is pure arithmetic, not the clock.
import { InvalidDateError } from "./errors";
import type { IsoDate } from "./types";

const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parse(date: IsoDate): [number, number, number] {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new InvalidDateError(`"${date}" is not a date (YYYY-MM-DD).`);
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const daysInMonth = (Date.UTC(y, m, 1) - Date.UTC(y, m - 1, 1)) / DAY_MS;
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth) throw new InvalidDateError(`${date} does not exist.`);
  return [y, m, d];
}

const utc = (date: IsoDate) => {
  const [y, m, d] = parse(date);
  return Date.UTC(y, m - 1, d);
};

/** Days from `from` (counted) to `to` (not counted). */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  return (utc(to) - utc(from)) / DAY_MS;
}

/** Every term is 12 months: the same day next year, Feb 29 -> Mar 1. */
export function termEnd(start: IsoDate): IsoDate {
  const [y, m, d] = parse(start);
  if (m === 2 && d === 29) return `${y + 1}-03-01`;
  return `${y + 1}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** 'Feb 22 2027', for line descriptions. */
export function formatDay(date: IsoDate): string {
  const [y, m, d] = parse(date);
  return `${MONTHS[m - 1]} ${d} ${y}`;
}
