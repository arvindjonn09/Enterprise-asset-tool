import { createHash } from "node:crypto";
import { assignM365Assets } from '@/lib/microsoft/m365-users';
import { NextResponse } from "next/server";
import {
  AssetManagementNotFoundError,
  AssetManagementConflictError,
  AssetManagementError,
  assignAsset,
  bulkImport,
  importDesktopRegister,
  completeDispatch,
  completeOffboarding,
  createDispatchRequest,
  decommissionAsset,
  deleteCourier,
  deleteReferenceItem,
  deleteReportingManager,
  getAssetManagement,
  getActivityPage,
  notifyDispatch,
  notifyDispatchRequest,
  notifyReportingManager,
  offboardEmployee,
  returnAsset,
  saveEmployee,
  saveCourier,
  saveManagedAsset,
  saveReferenceItem,
  saveReportingManager,
  updateDispatchRequest,
} from "@/lib/assets/asset-management";
import { requirePermission, type Permission } from "@/lib/auth/permissions";
import { roleHasPermission } from "@/lib/auth/permissions";
import { errorResponse } from "@/lib/http/http-errors";
import { readJsonObject } from "@/lib/http/request-body";
import { draftIssuedHandover, issueHandover, notifyIssuedHandover } from "@/lib/operations/handovers";
import { parseActivityFilters } from "@/lib/assets/activity-filters";
import { activityWorkbook } from "@/lib/reporting/activity-workbook";
import writeXlsxFile from "write-excel-file/node";
import { assetUsesPlace } from "@/lib/assets/desktop-register";
import {
  assetReportColumns,
  assetReportGeography,
  assetReportSheet,
  createAssetReportPdf,
  createPeopleReportPdf,
  buildAssetReportRows,
  type AssetReportRow,
} from "@/lib/reporting/asset-report";
import {
  buildPeopleReportRows,
  filterPeopleReport,
  peopleReportColumns,
  peopleReportCountry,
  peopleReportEmploymentTypes,
  peopleReportSheets,
  peopleReportState,
  type PeopleReportAllocation,
  type PeopleReportEmployee,
  type PeopleReportFilters,
} from "@/lib/reporting/people-report";
import { buildApplicationExportSheets } from "@/lib/reporting/application-export";
import { buildPeopleSummaryReport, buildSummaryReport, parseSummaryQuery, summarySheet } from "@/lib/reporting/summary-report";
import { getDb } from "@/lib/database/assets-db";
import { overviewAssetTypes, overviewLocationSummary, type OverviewData, type LocationSummaryType, type Scope } from "@/lib/dashboard/location-summary";
import { previewBulkAllocations } from "@/lib/assets/bulk-allocations";
import { assetImportCatalog } from "@/lib/assets/asset-import-catalog";
import { assetImportWorkbook, employeeImportWorkbook } from "@/lib/assets/asset-import-workbook";
import { importAssetTypes } from "@/lib/assets/import-templates";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const permission = requirePermission(request, "view_asset_management");
    if (!permission.ok)
      return NextResponse.json(
        { error: permission.error },
        { status: permission.status },
      );

    const search = new URL(request.url).searchParams;
    const format = search.get("format");
    if (format === "activity" || format === "activity-xlsx") {
      const download = format === "activity-xlsx";
      if (download && !roleHasPermission(permission.user.role, "export_asset_reports"))
        return NextResponse.json({ error: "Permission denied." }, { status: 403 });
      const filters = parseActivityFilters(request.headers.get("X-Activity-Filters"));
      if (!filters) return NextResponse.json({error:"Choose valid activity filters."}, {status:400});
      let query: string;
      try { query = decodeURIComponent(request.headers.get("X-Activity-Search") || ""); }
      catch { return NextResponse.json({ error: "Invalid activity search." }, { status: 400 }); }
      const page = Number(search.get("page") ?? 1);
      const audit = search.get("audit") === "1";
      if (audit && !roleHasPermission(permission.user.role, "view_asset_audit"))
        return NextResponse.json({ error: "Permission denied." }, { status: 403 });
      if (query.length > 256 || !Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(page * 25))
        return NextResponse.json({ error: "Invalid activity page or search." }, { status: 400 });
      const result = getActivityPage(permission.user, query, download ? 1 : page, audit, filters, download);
      if (download) {
        if (result.more) return NextResponse.json({error:"Narrow the filters before exporting."}, {status:413});
        return new NextResponse(await activityWorkbook(result), {headers:{
          "Cache-Control":"private, no-store",
          "Content-Disposition":'attachment; filename="activity.xlsx"',
          "Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "X-Content-Type-Options":"nosniff",
        }});
      }
      return NextResponse.json(result, {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    if (format === "import-template") {
      const { role, companyId } = permission.user;
      if (!companyId || !roleHasPermission(role, "manage_asset_records"))
        return NextResponse.json({ error: "Permission denied." }, { status: 403 });
      const employees = search.get("kind") === "employees";
      const type = employees ? undefined : importAssetTypes.find(item => item === search.get("assetType"));
      if (!type && !employees) return NextResponse.json({ error: "Choose an Asset Type from the import list." }, { status: 400 });
      const catalog = assetImportCatalog(getDb(), companyId);
      const workbook = await (type ? assetImportWorkbook(type, catalog) : employeeImportWorkbook(catalog.locations));
      return new NextResponse(new Uint8Array(workbook), { headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${type?.toLowerCase() || "employee"}-import-template.xlsx"`,
        "Cache-Control": "private, no-store",
      } });
    }
    const includeModelCatalogue = search.get("modelCatalogue") === "1"
      && roleHasPermission(permission.user.role, "manage_asset_reference_data");
    const data = getAssetManagement(permission.user, includeModelCatalogue);
    if (format) {
      if (!data.permissions.canExport)
        return NextResponse.json(
          { error: "Permission denied." },
          { status: 403 },
        );
      const params = search;
      const hierarchy = data.referenceData.locationHierarchy || [];
      const peopleRows = () => buildPeopleReportRows(
        data.employees as unknown as PeopleReportEmployee[],
        data.allocations as unknown as PeopleReportAllocation[],
        hierarchy,
      );
      const reportType = params.get("reportType") || "assets";
      if (reportType !== "assets" && reportType !== "people")
        return NextResponse.json({ error: "Choose Assets or People / users." }, { status: 400 });
      if (!["csv", "xlsx", "pdf", "all-xlsx", "overview-xlsx", "summary-xlsx"].includes(format))
        return NextResponse.json(
          { error: "Choose Excel or PDF as the report format." },
          { status: 400 },
        );
      const selected = params.getAll("column");
      const permitted: readonly string[] = reportType === "people" ? peopleReportColumns : assetReportColumns;
      if (selected.some(name => !permitted.includes(name)) || new Set(selected).size !== selected.length)
        return NextResponse.json({ error: "Choose valid report columns." }, { status: 400 });
      if (reportType === "people") {
        if (params.getAll("devices").length > 1 || !["0", "1"].includes(params.get("devices") ?? "1"))
          return NextResponse.json({ error: "Choose whether to include current devices." }, { status: 400 });
        if (format !== "xlsx" && format !== "pdf")
          return NextResponse.json({ error: "Choose Excel or PDF for the people report." }, { status: 400 });
        const reportRows = peopleRows();
        const country = peopleReportCountry(params.get("country") || "");
        const filters: PeopleReportFilters = {
          employmentType: params.get("employmentType") || "",
          region: params.get("region") || "",
          country,
          state: peopleReportState(country, params.get("state") || ""),
          location: params.get("location") || "",
          deviceStatus: params.get("deviceStatus") || "",
          deviceCount: params.get("deviceCount") || "",
        };
        const valid = (value: string | undefined, key: keyof PeopleReportFilters) => {
          if (!value) return true;
          if (key === "employmentType") return peopleReportEmploymentTypes.some(type => type === value);
          if (key === "deviceStatus") return value === "Assigned" || value === "Not assigned";
          if (key === "deviceCount") return /^(0|[1-9]\d*)$/.test(value) && Number.isSafeInteger(Number(value));
          return reportRows.some((row) => row[key] === value);
        };
        if (filters.deviceStatus && filters.deviceCount && (filters.deviceStatus === "Assigned") !== (Number(filters.deviceCount) > 0))
          return NextResponse.json({ error: "Device count conflicts with device status." }, { status: 400 });
        if (!(Object.keys(filters) as Array<keyof PeopleReportFilters>).every((key) => valid(filters[key], key)))
          return NextResponse.json({ error: "Choose valid report filters." }, { status: 400 });
        const filteredRows = filterPeopleReport(reportRows, filters);
        if (format === "xlsx") {
          const workbook = await writeXlsxFile(peopleReportSheets(filteredRows, selected, params.get("devices") !== "0")).toBuffer();
          const body = new Uint8Array(workbook.length);
          body.set(workbook);
          return new NextResponse(body, {
            headers: {
              "cache-control": "private, no-store",
              "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
              "content-disposition": 'attachment; filename="people-report.xlsx"',
              "x-content-type-options": "nosniff",
            },
          });
        }
        return new NextResponse(createPeopleReportPdf(filteredRows, filters), {
          headers: {
            "cache-control": "private, no-store",
            "content-type": "application/pdf",
            "content-disposition": 'attachment; filename="people-report.pdf"',
            "x-content-type-options": "nosniff",
          },
        });
      }
      if (format === "overview-xlsx") {
        const type = params.get("type");
        if (type !== "assets" && type !== "users")
          return NextResponse.json({ error: "Choose Assets or Users for the location report." }, { status: 400 });
        const scope: Scope = { region: params.get("region") || "", country: params.get("country") || "", area: params.get("state") || "", site: params.get("place") || "" };
        const requestedAssetType = type === "assets" ? (params.get("assetType") || "").trim() : "";
        const assetType = requestedAssetType ? overviewAssetTypes(data as unknown as OverviewData).find(value => value.toLowerCase() === requestedAssetType.toLowerCase()) : "";
        if (requestedAssetType && !assetType)
          return NextResponse.json({ error: "Choose a valid asset type for the location report." }, { status: 400 });
        const rows = overviewLocationSummary(data as unknown as OverviewData, scope, type as LocationSummaryType, assetType);
        const headers = type === "users"
          ? ["Country", "State", "Place", "Active users", "Users with assigned devices", "Devices assigned", "Users without devices"]
          : ["Country", "State", "Place", "Total assets", "Assigned devices", "In stock", "Retired"];
        const workbook = await writeXlsxFile([{
          sheet: type === "users" ? "Users by place" : "Assets by place",
          data: [
            (assetType ? ["Asset type", ...headers] : headers).map(value => ({ value, fontWeight: "bold" as const })),
            ...rows.map(row => [...(assetType ? [assetType] : []), ...(type === "users"
              ? [row.country, row.state, row.place, row.users, row.usersWithDevices, row.assignedDevices, row.users - row.usersWithDevices]
              : [row.country, row.state, row.place, row.assets, row.assignedAssets, row.availableAssets, row.retiredAssets])]),
          ],
        }]).toBuffer();
        const body = new Uint8Array(workbook.length);
        body.set(workbook);
        return new NextResponse(body, {
          headers: {
            "cache-control": "private, no-store",
            "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "content-disposition": `attachment; filename="${type}-by-location-${new Date().toISOString().slice(0, 10)}.xlsx"`,
            "x-content-type-options": "nosniff",
          },
        });
      }
      if (format === "summary-xlsx") {
        const type = params.get("summaryType") || "assets";
        if (type !== "assets" && type !== "people")
          return NextResponse.json({ error: "Choose Assets or People / users for the summary report." }, { status: 400 });
        const options = parseSummaryQuery(params, type);
        if (!options) return NextResponse.json({ error: "Choose valid summary report fields." }, { status: 400 });
        const report = type === "people" ? buildPeopleSummaryReport(peopleRows(), options) : buildSummaryReport(data.assets, hierarchy, options);
        const workbook = await writeXlsxFile([{ sheet: "Summary", data: summarySheet(report, options, type) }]).toBuffer();
        return new NextResponse(new Uint8Array(workbook), {
          headers: {
            "cache-control": "private, no-store",
            "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "content-disposition": `attachment; filename="summary-report-${new Date().toISOString().slice(0, 10)}.xlsx"`,
            "x-content-type-options": "nosniff",
          },
        });
      }
      if (format === "all-xlsx") {
        const workbook = await writeXlsxFile(buildApplicationExportSheets(getDb(), {
          companyId: permission.user.companyId!,
          includeAdmin: roleHasPermission(permission.user.role, "manage_company_users"),
          includeAudit: roleHasPermission(permission.user.role, "view_asset_audit"),
          includeFinancials: roleHasPermission(permission.user.role, "view_asset_financials"),
        })).toBuffer();
        const body = new Uint8Array(workbook.length);
        body.set(workbook);
        return new NextResponse(body, {
          headers: {
            "cache-control": "no-store",
            "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "content-disposition": `attachment; filename="application-data-${new Date().toISOString().slice(0, 10)}.xlsx"`,
            "x-content-type-options": "nosniff",
          },
        });
      }
      const filters = {
        region: params.get("region")?.trim() || "",
        country: peopleReportCountry(params.get("country") || ""),
        location: params.get("location") || "",
        state: params.get("state") || "",
        brand: params.get("brand") || "",
        model: params.get("model") || "",
        assetType: params.get("assetType") || "",
        status: params.get("status") || "",
      };
      const sites = [...new Set(data.assets.map(asset => asset.location))].map(location => assetReportGeography(location, hierarchy));
      const storedStatus = filters.status === "Instock" ? "Available" : filters.status;
      const valid = (
        value: string,
        key: "assetType" | "status" | "brand" | "model",
      ) => !value || data.assets.some((asset) => asset[key] === value);
      if (
        (filters.region && !sites.some(site => site.region === filters.region)) ||
        (filters.country && !sites.some(site => site.country === filters.country)) ||
        (filters.location && !sites.some(site => site.location === filters.location)) ||
        (filters.state && !sites.some(site => site.state === filters.state)) ||
        !valid(filters.brand, "brand") || !valid(filters.model, "model") ||
        !valid(filters.assetType, "assetType") ||
        !valid(storedStatus, "status")
      )
        return NextResponse.json(
          { error: "Choose valid report filters." },
          { status: 400 },
        );
      const reportRows = buildAssetReportRows(data.assets as unknown as AssetReportRow[], { ...filters, status: storedStatus }, data, hierarchy);

      if (format === "xlsx") {
        const includePlace = reportRows.some(row => assetUsesPlace(row.assetType)) || (!reportRows.length && assetUsesPlace(filters.assetType));
        if (!includePlace && selected.includes("Place"))
          return NextResponse.json({ error: "Place is unavailable for this selection." }, { status: 400 });
        const workbook = await writeXlsxFile([assetReportSheet(reportRows, includePlace, selected)]).toBuffer();
        const body = new Uint8Array(workbook.length);
        body.set(workbook);
        return new NextResponse(body, {
          headers: {
            "content-type":
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            "content-disposition":
              'attachment; filename="asset-report.xlsx"',
          },
        });
      }

      if (format === "pdf") {
        return new NextResponse(createAssetReportPdf(reportRows, filters), {
          headers: {
            "content-type": "application/pdf",
            "content-disposition": 'attachment; filename="asset-report.pdf"',
          },
        });
      }

      const escape = (value: unknown) => {
        const text = String(value ?? "");
        const safe = /^[\t\r\n]*[=+\-@]/.test(text) ? `'${text}` : text;
        return `"${safe.replaceAll('"', '""')}"`;
      };
      const includePlace = reportRows.some(row => assetUsesPlace(row.assetType)) || (!reportRows.length && assetUsesPlace(filters.assetType));
      const rows = reportRows.map((asset) => {
        const decommission = data.decommissions.find(
          (item) => item.assetId === asset.id,
        );
        return [
          asset.assetTag,
          asset.assetType,
          asset.brand,
          asset.model,
          asset.processor,
          asset.ram,
          asset.ssd,
          asset.serialNumber,
          asset.status === "Available" ? "Instock" : asset.status,
          asset.condition,
          asset.location,
          asset.vendor,
          asset.poNumber,
          asset.purchaseDate,
          asset.vendor ? asset.purchaseCurrency : "",
          asset.purchasePriceMinor != null && asset.purchasePriceMinor !== "" ? Number(asset.purchasePriceMinor) / 100 : "",
          asset.warrantyEndDate,
          decommission?.decommissionedAt,
          decommission?.reason,
          decommission?.details,
          decommission?.outcome,
          decommission?.recipientName,
          asset.assetOwner,
          asset.place,
          JSON.stringify(asset.storageDisks),
          asset.storageKnown,
          asset.warrantyStartDate,
          asset.yearsOld,
          asset.warnings?.map(w=>w.message).join("; ") || "",
          asset.region,
          asset.country,
        ]
          .filter((_, index) => index !== 23 || includePlace)
          .map(escape)
          .join(",");
      });
      return new NextResponse(
        [
          "Asset Tag,Asset Type,Brand,Model,Processor,RAM,Storage,Serial Number,Status,Condition,Location,Vendor,PO Number,Invoice Date,Currency,Purchase Price,Warranty End Date,Decommission Date,Decommission Reason,Decommission Details,Final Outcome,Recipient,Asset Owner,Place,Storage Disks,Storage Known,Warranty Start Date,Years old,Warnings,Region,Country".split(",").filter(value => value !== "Place" || includePlace).join(","),
          ...rows,
        ].join("\n"),
        {
          headers: {
            "content-type": "text/csv; charset=utf-8",
            "content-disposition": 'attachment; filename="asset-register.csv"',
          },
        },
      );
    }
    // The revision counter does not cover every field of the permission-filtered response.
    const body = JSON.stringify(data);
    const actor = permission.user;
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([actor.companyId, actor.id, actor.role]))
      .update(body)
      .digest("hex");
    const etag = `W/"assets-${fingerprint}"`;
    const headers = { etag, "Cache-Control": "private, no-store" };
    if (request.headers.get("if-none-match") === etag) {
      return new NextResponse(null, { status: 304, headers });
    }
    return new NextResponse(body, { headers: { ...headers, "Content-Type": "application/json" } });
  } catch (error) {
    return errorResponse(request, error, "Unable to load assets.");
  }
}

export async function POST(request: Request) {
  return save(request, 201);
}

export async function PUT(request: Request) {
  return save(request, 200);
}

async function save(request: Request, status: number) {
  try {
    const parsed = await readJsonObject(request, 2 * 1024 * 1024);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json(
        { error: "Request body must be a JSON object." },
        { status: 400 },
      );
    }
    const body = parsed as Record<string, unknown>;
    const action = body.action;
    if (typeof action !== "string") {
      return NextResponse.json(
        { error: "A supported action is required." },
        { status: 400 },
      );
    }
    const requiredPermission: Permission =
      action === "saveReference" || action === "deleteReference"
        ? body.type === "location" ? "manage_asset_allocations" : "manage_asset_reference_data"
        : action === "assign" || action === "bulkAssign" || action === "previewBulkAllocation" || action === "assignM365Laptop" || action === "assignM365Assets" ||
      action === "return" ||
      action === "decommission" ||
      action === "offboardEmployee" ||
      action === "completeOffboarding" ||
      action === "saveReportingManager" ||
      action === "deleteReportingManager" ||
      action === "saveCourier" ||
      action === "deleteCourier" ||
      action === "createDispatchRequest" ||
      action === "updateDispatchRequest" ||
      action === "completeDispatch" ||
      action === "resendDispatchRequest" ||
      action === "resendDispatch"
        ? "manage_asset_allocations"
        : "manage_asset_records";
    const permission = requirePermission(request, requiredPermission);
    if (!permission.ok)
      return NextResponse.json(
        { error: permission.error },
        { status: permission.status },
      );
    let result: unknown;
    switch (action) {
      case "previewBulkAllocation":
        result = previewBulkAllocations(body, permission.user);
        break;
      case "bulkAssign": {
        const preview = previewBulkAllocations(body, permission.user);
        if (preview.needsAttention) {
          return NextResponse.json(
            { error: "Resolve every row in the preview before saving.", result: preview },
            { status: 409 },
          );
        }
        const { assignments, handovers } = getDb().transaction(() => {
          const grouped = new Map<string, { employeeId: string; allocationIds: string[] }>();
          const created = preview.rows.map((row) => {
            const assignment = assignAsset(
              { employeeId: row.employeeId, assetId: row.assetId },
              permission.user,
            );
            const group = grouped.get(assignment.employeeId) || {
              employeeId: assignment.employeeId,
              allocationIds: [],
            };
            group.allocationIds.push(assignment.id);
            grouped.set(assignment.employeeId, group);
            return assignment;
          });
          const issued = [...grouped.values()].map((group) =>
            issueHandover(group.employeeId, group.allocationIds, { delivery: "in_person", location: "", notes: "" }, permission.user),
          );
          return { assignments: created, handovers: issued };
        })();
        const notifications = await Promise.allSettled(
          handovers.map((handover) => notifyIssuedHandover(permission.user, handover.id, handover.token)),
        );
        result = {
          imported: assignments.length,
          handoverEmailSent: notifications.length > 0 && notifications.every((notification) => notification.status === "fulfilled" && notification.value),
        };
        break;
      }
      case "desktopImport":
        result = importDesktopRegister(body, permission.user);
        break;
      case "bulkImport":
        result = bulkImport(body, permission.user);
        break;
      case "saveEmployee": {
        const employee = saveEmployee(body, permission.user);
        result = {
          ...employee,
          managerNotified:
            typeof body.id !== "string" || !body.id.trim()
              ? await notifyReportingManager(
                  employee.id,
                  "onboarding",
                  "",
                  permission.user,
                )
              : false,
        };
        break;
      }
      case "offboardEmployee":
        result = await offboardEmployee(body, permission.user);
        break;
      case "completeOffboarding":
        result = completeOffboarding(body, permission.user);
        break;
      case "saveReportingManager":
        result = saveReportingManager(body, permission.user);
        break;
      case "deleteReportingManager":
        result = deleteReportingManager(body, permission.user);
        break;
      case "saveCourier":
        result = saveCourier(body, permission.user);
        break;
      case "deleteCourier":
        result = deleteCourier(body, permission.user);
        break;
      case "createDispatchRequest": {
        const dispatch = createDispatchRequest(body, permission.user);
        result = {
          ...dispatch,
          ...await notifyDispatchRequest(dispatch.id, permission.user, body.draftOnly === true),
        };
        break;
      }
      case "updateDispatchRequest": {
        const dispatch = updateDispatchRequest(body, permission.user);
        result = { ...dispatch, ...await notifyDispatchRequest(dispatch.id, permission.user, body.draftOnly === true) };
        break;
      }
      case "completeDispatch": {
        const { dispatch, handover } = getDb().transaction(() => {
          const completed = completeDispatch(body, permission.user);
          return { dispatch: completed, handover: completed.allocationIds.length ? issueHandover(completed.employeeId, completed.allocationIds, { delivery: "posted", location: completed.location, notes: completed.notes }, permission.user) : null };
        })();
        if (body.draftOnly === true) {
          const shipment = await notifyDispatch(dispatch.id, permission.user, true);
          const handoverDrafts = handover ? await draftIssuedHandover(permission.user, handover.id, handover.token) : [];
          result = { id: dispatch.id, version: dispatch.version, handoverId: handover?.id, emailDrafts: [...(shipment.emailDrafts || []), ...handoverDrafts] };
          break;
        }
        const handoverEmailSent = handover ? await notifyIssuedHandover(permission.user, handover.id, handover.token) : undefined;
        result = { id: dispatch.id, version: dispatch.version, ...await notifyDispatch(dispatch.id, permission.user), handoverId: handover?.id, handoverEmailSent };
        break;
      }
      case "resendDispatchRequest": {
        const dispatchId = typeof body.id === "string" ? body.id.trim() : "";
        if (!dispatchId) throw new AssetManagementError("Dispatch request is required.");
        result = { id: dispatchId, ...await notifyDispatchRequest(dispatchId, permission.user, body.draftOnly === true) };
        break;
      }
      case "resendDispatch": {
        const dispatchId = typeof body.id === "string" ? body.id.trim() : "";
        if (!dispatchId)
          throw new AssetManagementError("Dispatch is required.");
        result = {
          id: dispatchId,
          ...await notifyDispatch(dispatchId, permission.user, body.draftOnly === true),
        };
        break;
      }
      case "saveReference":
        result = saveReferenceItem(body, permission.user);
        break;
      case "deleteReference":
        result = deleteReferenceItem(body, permission.user);
        break;
      case "assignM365Assets":
      case "assignM365Laptop":
      case "assign": {
        // One grouped handover per assignment action; its notice copies IT support and the reporting manager.
        const { assignments, handover } = action === "assign"
          ? getDb().transaction(() => {
            const assignment = assignAsset(body, permission.user);
            const notes = typeof body.handoverNotes === "string" ? body.handoverNotes.trim().slice(0, 2000) : "";
            return { assignments: [assignment], handover: issueHandover(assignment.employeeId, [assignment.id], { delivery: "in_person", location: "", notes }, permission.user) };
          })()
          : await assignM365Assets(body, permission.user);
        const handoverEmailSent = await notifyIssuedHandover(permission.user, handover.id, handover.token);
        result = action === "assign"
          ? { ...assignments[0], handoverId: handover.id, handoverEmailSent }
          : { assignments, handoverId: handover.id, handoverEmailSent };
        break;
      }
      case "return":
        result = returnAsset(body, permission.user);
        break;
      case "decommission":
        result = decommissionAsset(body, permission.user);
        break;
      case "saveAsset": {
        // Manual creates must identify the device. Imports and photo intake call saveManagedAsset directly with their own rules.
        if (!String(body.id || "").trim()) {
          const has = (value: unknown) => typeof value === "string" && value.trim() !== "";
          const missing = [
            !has(body.assetType || body.type) && "the asset type",
            !has(body.location) && "the location",
            !has(body.serialNumber) && !has(body.barcode) && "a manufacturer serial number or barcode",
          ].filter((item): item is string => Boolean(item));
          if (missing.length)
            return NextResponse.json({ error: `Add ${new Intl.ListFormat("en", { type: "conjunction" }).format(missing)} before saving.` }, { status: 400 });
        }
        result = saveManagedAsset(
          {
            ...body,
            assetType: body.assetType || body.type,
            description: body.description || body.detail,
            condition: body.condition || body.health,
          },
          permission.user,
        );
        break;
      }
      default:
        return NextResponse.json(
          { error: "Unsupported action." },
          { status: 400 },
        );
    }
    const responseStatus =
      (action === "saveAsset" || action === "saveEmployee") &&
      typeof body.id === "string" &&
      body.id.trim()
        ? 200
        : status;
    return NextResponse.json({ result }, { status: responseStatus, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof AssetManagementConflictError) {
      return NextResponse.json(
        {
          code: "EDIT_CONFLICT",
          error: error.message,
          current: error.current,
        },
        { status: 409 },
      );
    }
    const message = error instanceof Error ? error.message : "";
    if (error instanceof AssetManagementError && error.status)
      return errorResponse(request, error, "Unable to save asset-management record.");
    const serialConflict = /manufacturer serial number .*already/i.test(
      message,
    );
    const conflict = serialConflict || /unique/i.test(message);
    const notFound = error instanceof AssetManagementNotFoundError;
    if (serialConflict || conflict || notFound || error instanceof AssetManagementError) {
      return NextResponse.json(
        { error: serialConflict ? message : conflict
          ? "That identifier, email, serial number, or barcode is already in use in this organisation."
          : message },
        { status: conflict ? 409 : notFound ? 404 : 400 },
      );
    }
    return errorResponse(request, error, "Unable to save asset-management record.");
  }
}
