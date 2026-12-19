import "server-only";
import type { getSessionUser } from "@/lib/auth/auth-store";
import { roleHasPermission } from "@/lib/auth/permissions";
import { getDb } from "@/lib/database/assets-db";
import { AssetManagementError, migrateAssetManagementSchema } from "./asset-management";
import { blocksAssignment } from "./desktop-register";
import { assetTypes } from "./asset-specs";

type SessionUser = NonNullable<ReturnType<typeof getSessionUser>>;
type PreviewRow = {
  rowNumber: number;
  employeeEmail: string;
  assetType: string;
  serialNumber: string;
  status: string;
  message: string;
  employeeId?: string;
  employeeName?: string;
  assetId?: string;
  assetTag?: string;
  currentOwner?: string;
};

export function previewBulkAllocations(input: Record<string, unknown>, actor: SessionUser) {
  migrateAssetManagementSchema();
  if (!actor.companyId) throw new AssetManagementError("Organisation context is required.");
  if (!roleHasPermission(actor.role, "manage_asset_allocations"))
    throw new AssetManagementError("You do not have permission to assign assets.");
  const source = Array.isArray(input.rows) ? input.rows : [];
  if (!source.length || source.length > 1000)
    throw new AssetManagementError("Upload between 1 and 1,000 allocation rows.");

  const database = getDb();
  const seenSerials = new Set<string>();
  const rows: PreviewRow[] = source.map((raw, index) => {
    const item = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
    const employeeEmail = typeof item.employeeEmail === "string" ? item.employeeEmail.trim().toLowerCase() : "";
    const requestedType = typeof item.assetType === "string" ? item.assetType.trim() : "";
    const assetType = assetTypes.find((type) => type.toLowerCase() === requestedType.toLowerCase()) || requestedType;
    const serialNumber = typeof item.serialNumber === "string" ? item.serialNumber.trim().toUpperCase() : "";
    const rowNumber = Number(item.rowNumber) > 1 ? Number(item.rowNumber) : index + 2;
    const row: PreviewRow = { rowNumber, employeeEmail, assetType, serialNumber, status: "", message: "" };

    if (!employeeEmail || !assetType || !serialNumber) {
      row.status = "Missing information";
      row.message = `Add ${[!employeeEmail && "employee email", !assetType && "asset type", !serialNumber && "serial number"].filter(Boolean).join(", ")}.`;
      return row;
    }
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(employeeEmail)) {
      row.status = "Invalid email";
      row.message = "Enter a valid employee email address.";
      return row;
    }
    if (employeeEmail.length > 254 || serialNumber.length > 100 || !assetTypes.some((type) => type.toLowerCase() === assetType.toLowerCase())) {
      row.status = "Invalid information";
      row.message = "Check the email, asset type, or serial number.";
      return row;
    }
    const serialKey = serialNumber.toLowerCase();
    if (seenSerials.has(serialKey)) {
      row.status = "Duplicate serial";
      row.message = "This serial number appears more than once in the upload.";
      return row;
    }
    seenSerials.add(serialKey);

    const employee = database.prepare(`select id, full_name as name, status from asset_employees
      where company_id=? and lower(work_email)=?`).get(actor.companyId, employeeEmail) as
      { id: string; name: string; status: string } | undefined;
    if (!employee) {
      row.status = "Employee not found";
      row.message = "No employee with this email exists in the organisation.";
      return row;
    }
    if (employee.status !== "Active") {
      row.status = "Employee inactive";
      row.message = "Only active employees can receive assets.";
      return row;
    }
    row.employeeId = employee.id;
    row.employeeName = employee.name;

    const asset = database.prepare(`select id, name as assetTag, type as assetType, status, health from assets
      where company_id=? and upper(serial_number)=?`).get(actor.companyId, serialNumber) as
      { id: string; assetTag: string; assetType: string; status: string; health: string } | undefined;
    if (!asset) {
      row.status = "Asset not found";
      row.message = "Add this device in Assets first, or correct its serial number.";
      return row;
    }
    row.assetId = asset.id;
    row.assetTag = asset.assetTag;
    if (asset.assetType.toLowerCase() !== assetType.toLowerCase()) {
      row.status = "Type mismatch";
      row.message = `This serial belongs to a ${asset.assetType}, not a ${assetType}.`;
      return row;
    }
    if (asset.status === "Assigned") {
      const allocation = database.prepare(`select employees.id as employeeId, employees.full_name as employeeName from asset_allocations
        join asset_employees employees on employees.id=asset_allocations.employee_id and employees.company_id=asset_allocations.company_id
        where asset_allocations.company_id=? and asset_allocations.asset_id=? and asset_allocations.returned_at is null`)
        .get(actor.companyId, asset.id) as { employeeId: string; employeeName: string } | undefined;
      row.currentOwner = allocation?.employeeName || "Another employee";
      row.status = "Already assigned";
      row.message = allocation?.employeeId === employee.id
        ? "This device is already assigned to this employee."
        : `This device is already assigned to ${row.currentOwner}.`;
      return row;
    }
    if (blocksAssignment(asset.health || "")) {
      row.status = "Unavailable";
      row.message = "This device needs repair before assignment.";
      return row;
    }
    if (asset.status !== "Available") {
      row.status = "Unavailable";
      row.message = `This device is currently ${asset.status.toLowerCase()} and cannot be assigned.`;
      return row;
    }
    row.status = "Ready to assign";
    row.message = "Asset is already in the register and available for a new assignment.";
    return row;
  });

  return {
    rows,
    ready: rows.filter((row) => row.status === "Ready to assign").length,
    needsAttention: rows.filter((row) => row.status !== "Ready to assign").length,
  };
}
