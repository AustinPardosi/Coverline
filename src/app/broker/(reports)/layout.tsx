import type { ReactNode } from "react";
import { ReportTabs } from "@/components/ReportTabs";

/** A route group: the reports keep their URLs and share the tab strip. */
export default function ReportsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-6">
      <ReportTabs />
      {children}
    </div>
  );
}
