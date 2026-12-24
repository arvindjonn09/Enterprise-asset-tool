import { NextResponse } from "next/server";
import { AssetManagementConflictError } from "@/lib/assets/asset-management";
import { completeStocktake, createStocktake, listOperations, markNotificationRead, openRepair, recordStocktakeObservation, scanStocktake, startStocktake, updateRepair, updateStocktakeObservation, witnessHandover } from "@/lib/operations/asset-operations";
import { cancelHandover, createHandover, listHandoverWorkspace, makeHandoverDevicePermanent, recordHandoverInPerson, resendHandoverLink, returnHandoverDevice, reviewHandoverStaffEmail, sendPreparedHandoverLink } from "@/lib/operations/handovers";
import { errorResponse } from "@/lib/http/http-errors";
import { requirePermission, type Permission } from "@/lib/auth/permissions";
import { readJsonObject } from "@/lib/http/request-body";

const commandPermissions: Record<string, Permission> = {
  createStocktake: "manage_asset_allocations",
  startStocktake: "manage_asset_allocations",
  scanStocktake: "manage_asset_allocations",
  recordStocktakeObservation: "manage_asset_allocations",
  updateStocktakeObservation: "manage_asset_allocations",
  completeStocktake: "manage_asset_allocations",
  openRepair: "manage_asset_records",
  updateRepair: "manage_asset_records",
  witnessHandover: "manage_asset_allocations",
  createHandover: "manage_asset_allocations",
  recordHandoverInPerson: "manage_asset_allocations",
  resendHandoverLink: "manage_asset_allocations",
  sendPreparedHandoverLink: "manage_asset_allocations",
  reviewHandoverStaffEmail: "manage_asset_allocations",
  cancelHandover: "manage_asset_allocations",
  makeHandoverDevicePermanent: "manage_asset_allocations",
  returnHandoverDevice: "manage_asset_allocations",
  markNotificationRead: "view_asset_management",
};

export async function GET(request: Request) {
  try {
    const permission = requirePermission(request, "view_asset_management");
    if (!permission.ok) return NextResponse.json({ error: permission.error }, { status: permission.status });
    const data = listOperations(permission.user);
    const params = new URL(request.url).searchParams;
    if (params.get("view") === "handovers") Object.assign(data, { handoverWorkspace: listHandoverWorkspace(permission.user) });
    const kind = params.get("format");
    if (kind) {
      const exportPermission = requirePermission(request, "export_asset_reports");
      if (!exportPermission.ok) return NextResponse.json({ error: exportPermission.error }, { status: exportPermission.status });
      const sources: Record<string, Array<Record<string, unknown>>> = {
        stocktakes: data.stocktakes as Array<Record<string, unknown>>,
        repairs: data.repairs as Array<Record<string, unknown>>,
        handovers: data.handovers as Array<Record<string, unknown>>,
      };
      const rows = sources[kind];
      if (!rows) return NextResponse.json({ error: "Choose a valid report format." }, { status: 400 });
      const columns = [...new Set(rows.flatMap((row) => Object.keys(row)).filter((column) => !/id$/i.test(column)))];
      const cell = (value: unknown) => {
        const raw = String(value ?? "");
        const safe = /^[\t\r\n]*[=+\-@]/.test(raw) ? `'${raw}` : raw;
        return `"${safe.replaceAll('"', '""')}"`;
      };
      return new NextResponse([columns.map(cell).join(","), ...rows.map((row) => columns.map((column) => cell(row[column])).join(","))].join("\n"), {
        headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${kind}-report.csv"` },
      });
    }
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(request, error, "Unable to load operational workflows.");
  }
}

export async function POST(request: Request) {
  try {
    const parsed = await readJsonObject(request, 256 * 1024);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400 });
    const body = parsed as Record<string, unknown>;
    const action = typeof body.action === "string" ? body.action : "";
    const required = commandPermissions[action];
    if (!required) return NextResponse.json({ error: "Unsupported action." }, { status: 400 });
    const permission = requirePermission(request, required);
    if (!permission.ok) return NextResponse.json({ error: permission.error }, { status: permission.status });
    const commands: Record<string, () => unknown> = {
      createStocktake: () => createStocktake(body, permission.user),
      startStocktake: () => startStocktake(body, permission.user),
      scanStocktake: () => scanStocktake(body, permission.user),
      recordStocktakeObservation: () => recordStocktakeObservation(body, permission.user),
      updateStocktakeObservation: () => updateStocktakeObservation(body, permission.user),
      completeStocktake: () => completeStocktake(body, permission.user),
      openRepair: () => openRepair(body, permission.user),
      updateRepair: () => updateRepair(body, permission.user),
      witnessHandover: () => witnessHandover(body, permission.user),
      createHandover: () => createHandover(body, permission.user),
      recordHandoverInPerson: () => recordHandoverInPerson(body, permission.user),
      resendHandoverLink: () => resendHandoverLink(body, permission.user),
      sendPreparedHandoverLink: () => sendPreparedHandoverLink(body, permission.user),
      reviewHandoverStaffEmail: () => reviewHandoverStaffEmail(body, permission.user),
      cancelHandover: () => cancelHandover(body, permission.user),
      makeHandoverDevicePermanent: () => makeHandoverDevicePermanent(body, permission.user),
      returnHandoverDevice: () => returnHandoverDevice(body, permission.user),
      markNotificationRead: () => markNotificationRead(body, permission.user),
    };
    return NextResponse.json({ result: await commands[action]() }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof AssetManagementConflictError) return NextResponse.json({ code: "EDIT_CONFLICT", error: error.message, current: error.current }, { status: 409 });
    return errorResponse(request, error, "Unable to save the workflow.");
  }
}
