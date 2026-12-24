import { ReportSelections } from "@/components/assets/report-builder";

export default function ReportsLayout({ children }: { children: React.ReactNode }) {
  return <ReportSelections>{children}</ReportSelections>;
}
