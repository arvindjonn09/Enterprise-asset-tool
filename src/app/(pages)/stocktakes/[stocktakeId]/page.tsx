import { OperationsModulePage } from "@/components/operations/operations-module-page";

export default async function StocktakeWorkspacePage({ params }: { params: Promise<{ stocktakeId: string }> }) {
  const { stocktakeId } = await params;
  return <OperationsModulePage kind="stocktakes" stocktakeId={stocktakeId} />;
}
