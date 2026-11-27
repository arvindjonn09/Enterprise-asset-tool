import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/http/http-errors";
import { requirePermission } from "@/lib/auth/permissions";
import { readJsonObject } from "@/lib/http/request-body";
import { listOnboardings, saveOnboarding, updateOnboarding } from "@/lib/onboarding/onboarding";
import { queueOperationalEmail } from "@/lib/operations/asset-operations";
import { listTaxonomy } from "@/lib/database/assets-db";

export const runtime = "nodejs";
export function GET(request: Request) {
  try {
    const auth = requirePermission(request,"view_asset_management");
    if (!auth.ok) return NextResponse.json({error:auth.error},{status:auth.status});
    const taxonomy = listTaxonomy(auth.user);
    return NextResponse.json({ onboardings: listOnboardings(auth.user), locations: taxonomy.locations, vendorEmployees: taxonomy.vendorEmployees },{headers:{"Cache-Control":"no-store"}});
  } catch (error) { return errorResponse(request,error,"Unable to load onboarding requests."); }
}
export async function POST(request: Request) {
  try {
    const auth = requirePermission(request,"manage_asset_allocations");
    if (!auth.ok) return NextResponse.json({error:auth.error},{status:auth.status});
    const body = await readJsonObject(request,256*1024);
    if (!body) return NextResponse.json({error:"Request body must be a JSON object."},{status:400});
    const input = body as Record<string,unknown>;
    if (input.action === "update" && input.command === "transfer") {
      const records = requirePermission(request,"manage_asset_records");
      if (!records.ok) return NextResponse.json({error:records.error},{status:records.status});
    }
    const result = input.action === "save" ? saveOnboarding(input,auth.user) : updateOnboarding(input,auth.user);
    const shouldNotify = input.action === "save" || (input.action === "update" && input.command === "advance");
    if (shouldNotify) {
      const item = listOnboardings(auth.user).find((row) => (row as {id:string}).id === result.id) as Record<string,unknown>|undefined;
      if (item) {
        const status = String(item.status).replaceAll("_"," ");
        const subject = `Onboarding ${status}: ${item.employeeName} (#${item.ticketNumber})`;
        const text = `${item.employeeName}'s onboarding is now ${status}.\n\nJoining date: ${item.joiningDate || "Missing"}\nLocation: ${item.location || "Missing"}\nAsset: ${item.assetTag || "Not assigned"}\n\nAsset Management`;
        const recipients = [...new Set([String(item.hrEmail||""),String(item.managerEmail||"")].filter(Boolean))];
        for (const to of recipients) queueOperationalEmail(auth.user,to,subject,text,"onboarding");
      }
    }
    return NextResponse.json({result,message:input.action === "update" && input.command === "transfer" ? "Transferred to People." : undefined});
  } catch (error) { return errorResponse(request,error,"Unable to save onboarding request."); }
}
