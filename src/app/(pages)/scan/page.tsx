import { redirect } from "next/navigation";

// ponytail: phone scanning is deferred to a later version (phones cannot reach the
// application network). Old links and app shortcuts land on Assets. To restore,
// render <AssetModulePage view="assets" /> from "@/components/assets/asset-module-page"
// again and re-add the Scan entries in app-navigation.ts. Plan: C:\assests\scan\PLAN.md.
export default function ScanPage() {
  redirect("/assets");
}
