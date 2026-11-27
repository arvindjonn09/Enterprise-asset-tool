import { AssetModulePage } from "@/components/assets/asset-module-page";

export default async function OverviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  return <AssetModulePage view="overview" overviewMode={params.view === "user" ? "user" : "asset"} />;
}
