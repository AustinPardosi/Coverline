/** The broker's reports: one "Reports" link in the header, then a tab per report (app/broker/(reports)/layout.tsx). */
export const REPORTS = [
  { href: "/broker/earned-premium", label: "Earned premium" },
  { href: "/broker/journal", label: "Journal" },
  { href: "/broker/commissions", label: "Commissions" },
  { href: "/broker/reconciliation", label: "Reconciliation" },
] as const;
