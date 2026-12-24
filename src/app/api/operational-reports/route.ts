import { NextResponse } from "next/server";
import writeXlsxFile from "write-excel-file/node";
import { requirePermission, roleHasPermission } from "@/lib/auth/permissions";
import { getDb, listTaxonomy } from "@/lib/database/assets-db";
import { readJsonObject } from "@/lib/http/request-body";
import { errorResponse, PublicError } from "@/lib/http/http-errors";
import { migrateOnboardingSchema } from "@/lib/onboarding/onboarding";
import { sydneyDate } from "@/components/dashboard/warranty-summary";
import { operationalReport } from "@/lib/reporting/operational-report";
import { exportLimit, pageSize, reports, validOptions } from "@/lib/reporting/operational-options";

export async function POST(request:Request) {
  try {
    const auth=requirePermission(request,"view_asset_management");
    if (!auth.ok) return NextResponse.json({error:auth.error},{status:auth.status});
    const user=auth.user;
    const {config,page,download}=await readJsonObject(request);
    if (!user.companyId || (download && !roleHasPermission(user.role,"export_asset_reports")))
      throw new PublicError("Permission denied.",403);
    if (typeof download!=="boolean" || typeof page!=="number" || !Number.isSafeInteger(page*pageSize) ||
      !Number.isInteger(page) || page<1 || !validOptions(config))
      throw new PublicError("Check the report, dates and filters.",400);
    if (config.report==="onboarding" || config.report==="stock") migrateOnboardingSchema();
    const financial=roleHasPermission(user.role,"view_asset_financials");
    const result=operationalReport(getDb(),user.companyId,config,sydneyDate(new Date()),financial,listTaxonomy(user).locationHierarchy);
    if (!result.columns.length || result.columns.length!==(config.columns.length || result.available.length))
      throw new PublicError("These columns are unavailable. Reset the report.",400);
    const headers={"Cache-Control":"private, no-store"};
    if (!download) return NextResponse.json({...result,rows:result.rows.slice((page-1)*pageSize,page*pageSize),
      owner:JSON.stringify([user.companyId,user.id])},{headers});
    if (result.total>exportLimit) throw new PublicError("Narrow the filters to 10,000 rows or fewer.",413);
    const metadata=[["Report",reports[config.report].title],["Generated",new Date().toISOString()],["Sydney date",result.today],
      ["Period",result.range],["Search",config.query],["Rows",String(result.total)],["Definition",reports[config.report].note],
      ...Object.entries(config.filters).filter(([,values])=>values.length).map(([key,values])=>[key,values.join(", ")])];
    const bytes=await writeXlsxFile([
      {sheet:"Report",data:[result.columns.map(value=>({value,fontWeight:"bold" as const})),...result.rows]},
      {sheet:"Filters",data:metadata},
    ]).toBuffer();
    return new NextResponse(new Uint8Array(bytes),{headers:{...headers,
      "Content-Disposition":'attachment; filename="'+config.report+'-'+result.today+'.xlsx"',
      "Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet","X-Content-Type-Options":"nosniff"}});
  } catch (error) { return errorResponse(request,error,"Unable to build this report."); }
}
