import { asc, eq } from "drizzle-orm";
import { daysBetween } from "@/domain/dates";
import { earnedPremium } from "@/domain/earned";
import type { IsoDate } from "@/domain/types";
import { db } from "@/server/db/client";
import { customers, policies } from "@/server/db/schema";
import { loadState } from "./policyService";

/** Policy premium, earned and unearned for every policy as of a date, oldest policy first, with book totals. */
// ponytail: one state load per policy; a summary query when the book outgrows a few hundred policies.
export async function earnedPremiumReport(asOf: IsoDate) {
  daysBetween(asOf, asOf); // InvalidDateError for a date that does not exist, even with an empty book
  const rows = await db
    .select({ id: policies.id, policyNumber: policies.policyNumber, status: policies.status, legalName: customers.legalName })
    .from(policies)
    .innerJoin(customers, eq(customers.id, policies.customerId))
    .orderBy(asc(policies.policyNumber));
  const book = await Promise.all(rows.map(async (row) => ({ ...row, ...earnedPremium(await loadState(db, row.id), asOf) })));
  const total = (key: "premiumCents" | "earnedCents" | "unearnedCents") => book.reduce((sum, p) => sum + p[key], 0);
  return { asOf, policies: book, totals: { premiumCents: total("premiumCents"), earnedCents: total("earnedCents"), unearnedCents: total("unearnedCents") } };
}
