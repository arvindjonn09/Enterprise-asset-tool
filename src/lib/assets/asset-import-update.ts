import { createHash } from "node:crypto";
import type Database from "better-sqlite3";
import { findEmployeeForAssetImport, isExistingAssetAssignable } from "./asset-import-assignment";
import { canMoveDecommissionedToRetired, decommissionRetirementDeadline } from "./asset-status";
import { blocksAssignment, conditionChoices, parseDisks, storageLabel, validateDisks, type AssetWarning, type StorageDisk } from "./desktop-register";

type StoredDetails = {
  version: number; status: string; owner: string | null; allocationId: string | null;
  assignee: string | null; assigneeEmail: string | null; processor: string | null; ram: string | null;
  detail: string | null; location: string | null; health: string | null; ssd: string | null;
  storage_disks: string | null; storage_known: number | null; review_warnings: string | null;
};
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";

export function planAssetImportUpdate(db: Database.Database, companyId: string, assetId: string, row: Record<string, unknown>, canAllocate: boolean) {
  const current = db.prepare(`select assets.version, assets.status, assets.owner, assets.processor, assets.ram, assets.detail,
    assets.location, assets.health, assets.ssd, assets.storage_disks, assets.storage_known, assets.review_warnings,
    allocations.id as allocationId, employees.full_name as assignee, employees.work_email as assigneeEmail
    from assets left join asset_allocations allocations on allocations.asset_id = assets.id
      and allocations.company_id = assets.company_id and allocations.returned_at is null
    left join asset_employees employees on employees.id = allocations.employee_id and employees.company_id = assets.company_id
    where assets.id = ? and assets.company_id = ?`).get(assetId, companyId) as StoredDetails | undefined;
  if (!current) return { error: "This device was not found in Assets." } as const;

  const email = text(row.employeeEmail).toLowerCase();
  let assignment: { id: string; name: string } | undefined;
  if (email && (current.allocationId || current.status === "Assigned") && email !== text(current.assigneeEmail).toLowerCase()) {
    const assignee = current.assignee || current.owner;
    return { error: `Employee Email does not match the current assignment${assignee ? ` to ${assignee}` : ""}.` } as const;
  }
  if (email && !current.allocationId && current.status !== "Assigned") {
    if (!isExistingAssetAssignable(current.status))
      return { error: `This device is ${current.status} in Assets. Clear Employee Email to update its details.` } as const;
    if (!canAllocate)
      return { error: "You do not have permission to assign assets. Clear Employee Email to update its details." } as const;
    const recipient = findEmployeeForAssetImport(db, companyId, email);
    if (recipient.error) return { error: recipient.error } as const;
    assignment = recipient.employee;
  }

  const changes: { field: string; before: string; after: string }[] = [];
  const patch: Partial<Record<"status" | "processor" | "ram" | "detail" | "location" | "health" | "ssd" | "storage_disks" | "storage_known" | "review_warnings", string | number>> = {};
  const location = text(row.location);
  if (location && location.toLowerCase() !== text(current.location).toLowerCase()) {
    const registered = db.prepare(`select name from company_reference_items
      where company_id=? and type='location' and name=? collate nocase`).get(companyId, location) as { name: string } | undefined;
    if (!registered) return { error: "Choose a Location registered in Administration." } as const;
    patch.location = registered.name;
    changes.push({ field: "Location", before: current.location || "(blank)", after: registered.name });
  }
  if (row.status === "Retired") {
    if (current.allocationId || !["Available", "Retired", "Decommissioned"].includes(current.status))
      return { error: "Only an unassigned Instock device can be retired by bulk import." } as const;
    if (current.status === "Decommissioned" && !canMoveDecommissionedToRetired(current.status))
      return { error: `Decommissioned assets can move to Retired through ${decommissionRetirementDeadline}.` } as const;
    if (current.status !== "Retired") {
      patch.status = "Retired";
      changes.push({ field: "Status", before: current.status === "Available" ? "Instock" : current.status, after: "Retired" });
    }
  }
  for (const [input, column, label] of [["processor", "processor", "Processor"], ["ram", "ram", "RAM"], ["description", "detail", "Description"], ["condition", "health", "Condition"]] as const) {
    let value = text(row[input]);
    if (!value || value === current[column]) continue;
    if (input === "condition") {
      const condition = conditionChoices.find(choice => choice.toLowerCase() === value.toLowerCase());
      if (!condition) return { error: "Choose a valid asset condition." } as const;
      value = condition;
    }
    if (value === current[column]) continue;
    patch[column] = value;
    changes.push({ field: label, before: current[column] || "(blank)", after: value });
  }

  const storage = text(row.ssd);
  const diskList = text(row.storageDisks);
  const knownValue = typeof row.storageKnown === "boolean" ? String(row.storageKnown) : text(row.storageKnown).toLowerCase();
  if (knownValue && !["true", "false"].includes(knownValue)) return { error: "Choose TRUE or FALSE for Storage Known." } as const;
  const newStorage = storage && storage !== text(current.ssd);
  if (newStorage || diskList || knownValue) {
    const legacy = parseDisks(current.ssd || "");
    const previousDisks = current.storage_disks ? JSON.parse(current.storage_disks) as StorageDisk[] : legacy.disks;
    const previousKnown = current.storage_known == null ? legacy.known : Boolean(current.storage_known);
    let disks = previousDisks;
    if (diskList) {
      try { disks = validateDisks(JSON.parse(diskList)); }
      catch (error) { return { error: error instanceof SyntaxError ? "Storage Disks must contain a JSON array." : error instanceof Error ? error.message : "Invalid Storage Disks." } as const; }
    } else if (newStorage) {
      const parsed = parseDisks(storage);
      if (!parsed.known) return { error: "Enter Storage in GB or TB. Separate multiple drives with /, or use Storage Disks for a detailed list." } as const;
      disks = parsed.disks;
    }
    const known = knownValue ? knownValue === "true" : previousKnown;
    const beforeDisks = JSON.stringify(previousDisks);
    const afterDisks = JSON.stringify(disks);
    if (afterDisks !== beforeDisks) {
      patch.storage_disks = afterDisks;
      const beforeLabel = storageLabel(previousDisks, previousKnown) || "(blank)";
      const afterLabel = storageLabel(disks, known) || "(blank)";
      changes.push(beforeLabel === afterLabel ? { field: "Storage disks", before: beforeDisks, after: afterDisks }
        : { field: "Storage", before: beforeLabel, after: afterLabel });
    }
    if (known !== previousKnown) {
      patch.storage_known = Number(known);
      changes.push({ field: "Storage Known", before: previousKnown ? "Yes" : "No", after: known ? "Yes" : "No" });
    }
    if (patch.storage_disks !== undefined || patch.storage_known !== undefined) {
      patch.ssd = storageLabel(disks, known);
      patch.storage_disks = afterDisks;
      patch.storage_known = Number(known);
    }
  }

  const resolved = new Set<string>();
  if (patch.health) resolved.add("condition");
  if (patch.ram) resolved.add("ram");
  if (patch.storage_known === 1 && (JSON.parse(String(patch.storage_disks)) as StorageDisk[]).every(disk => disk.capacity)) resolved.add("storage");
  if (resolved.size && current.review_warnings) {
    const warnings = JSON.parse(current.review_warnings) as AssetWarning[];
    const remaining = warnings.filter(warning => !resolved.has(warning.field));
    if (remaining.length !== warnings.length) patch.review_warnings = JSON.stringify(remaining);
  }
  if (assignment && blocksAssignment(String(patch.health ?? current.health ?? "")))
    return { error: "This device needs repair before assignment." } as const;
  const reviewed = [assetId, current, patch, ...(assignment ? [{ ...assignment, email }] : [])];
  const revision = createHash("sha256").update(JSON.stringify(reviewed)).digest("hex");
  const previous = Object.fromEntries((Object.keys(patch) as (keyof typeof patch)[]).map(column => [column, current[column]]));
  return { changes, revision, assignment, previous, patch, apply(actorId: string) {
    const columns = Object.keys(patch).map(column => `${column} = @${column}`).join(", ");
    return db.prepare(`update assets set ${columns}, updated_by = @actorId, updated_at = @now, version = version + 1
      where id = @assetId and company_id = @companyId and version = @version`)
      .run({ ...patch, actorId, now: new Date().toISOString(), assetId, companyId, version: current.version }).changes === 1;
  } } as const;
}
