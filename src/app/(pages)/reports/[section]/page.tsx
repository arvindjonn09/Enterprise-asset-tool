import { notFound } from "next/navigation";
import { AssetModulePage } from "@/components/assets/asset-module-page";
import { reportIds } from "@/lib/reporting/operational-options";

export default async function ReportPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (!["assets", "people", "summary", "lifecycle", "scheduled", "ageing", ...reportIds].includes(section)) notFound();
  return <AssetModulePage view="reports" />;
}
