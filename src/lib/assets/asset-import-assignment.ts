import { blocksAssignment } from "./desktop-register";
import type Database from "better-sqlite3";

type ImportAsset = { id: string; assetType: string; status: string; health: string; owner: string | null };

export function findAssetForImport(db: Database.Database, companyId: string, serial: string, barcode: string) {
  const select = "select id, type as assetType, status, health, owner from assets where company_id = ?";
  const serialMatches = serial ? db.prepare(`${select} and serial_number = ? collate nocase limit 2`).all(companyId, serial) as ImportAsset[] : [];
  const barcodeMatches = barcode ? db.prepare(`${select} and barcode = ? collate nocase limit 2`).all(companyId, barcode) as ImportAsset[] : [];
  return { bySerial: serialMatches[0], byBarcode: barcodeMatches[0], ambiguous: serialMatches.length > 1 || barcodeMatches.length > 1 };
}

export function findEmployeeForAssetImport(db: Database.Database, companyId: string, email: string) {
  if (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email))
    return { error: "Enter a valid Employee Email." } as const;
  const employees = db.prepare(`select id, full_name as name, status from asset_employees
    where company_id = ? and work_email = ? collate nocase limit 2`).all(companyId, email) as { id: string; name: string; status: string }[];
  if (!employees.length) return { error: "Employee Email was not found in this organisation. Add the employee in Employees or correct the email." } as const;
  if (employees.length > 1) return { error: "Employee Email matches multiple employees. Correct the email in Employees before importing." } as const;
  if (employees[0].status !== "Active") return { error: "Only an active employee can receive an asset." } as const;
  return { employee: employees[0] } as const;
}

export function checkAssetImportAssignment(db: Database.Database, companyId: string, asset: ImportAsset, employeeId: string, assetType: string, status: string) {
  if (asset.assetType.toLowerCase() !== assetType.toLowerCase())
    return { error: `This device is registered as ${asset.assetType}. Choose the matching Asset Type.` } as const;
  const current = db.prepare(`select allocations.employee_id as id, employees.full_name as name from asset_allocations allocations
    left join asset_employees employees on employees.id = allocations.employee_id and employees.company_id = allocations.company_id
    where allocations.company_id = ? and allocations.asset_id = ? and allocations.returned_at is null
    order by allocations.assigned_at desc, allocations.id desc`).get(companyId, asset.id) as { id: string; name: string | null } | undefined;
  if (current?.id === employeeId) return { alreadyAssigned: true } as const;
  if (current || asset.status === "Assigned") {
    const owner = current?.name || asset.owner;
    return { error: owner ? `This device is already assigned to ${owner}.` : "This device is already assigned to another employee." } as const;
  }
  if (blocksAssignment(asset.health || "")) return { error: "This device needs repair before assignment." } as const;
  if (!isExistingAssetAssignable(asset.status)) return { error: `This device is ${asset.status} in Assets. Only Instock or Reserved devices can be assigned.` } as const;
  if (status && !isExistingAssetAssignable(status)) return { error: "Use Instock or Reserved in the Status column, or leave it blank to assign an existing device." } as const;
  return { alreadyAssigned: false } as const;
}

export function isAssetImportInStock(status: string) {
  return ["instock", "available"].includes(status.toLowerCase());
}

export function isExistingAssetAssignable(status: string) {
  return isAssetImportInStock(status) || status.toLowerCase() === "reserved";
}
