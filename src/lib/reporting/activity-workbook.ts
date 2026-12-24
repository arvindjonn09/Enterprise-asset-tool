import writeXlsxFile from "write-excel-file/node";
import { activityTimestamp } from "../assets/activity-time.ts";
import type { ActivityResult } from "../assets/activity-filters.ts";

export async function activityWorkbook(result:ActivityResult) {
  const hierarchy = new Map(result.sites.map(site => [site.location.toLowerCase(), site]));
  const headers = ["When (Sydney)", "Action", "Category", "Asset / record", "Type", "Serial number", "Employee",
    "Performed by", "Region", "Country", "State", "Site", "Result", "Notes", "Changes (before → after)"];
  const data = result.rows.map(row => {
    const geo = hierarchy.get(row.location.toLowerCase());
    const changes = row.changes.map(change => change.field + ": " + change.before + " → " + change.after).join("\n");
    return [activityTimestamp(row.occurredAt),row.action,row.category,row.assetTag,row.assetType,row.serialNumber,
      row.employeeName,row.actorName,geo?.region || "",geo?.country || "",geo?.area || "",row.location,row.result,row.notes,changes]
      .map(value => ({type:String,value}));
  });
  const bytes = await writeXlsxFile([{sheet:"Activity",data:[headers.map(value=>({value,fontWeight:"bold" as const})),...data]}]).toBuffer();
  return new Uint8Array(bytes);
}
