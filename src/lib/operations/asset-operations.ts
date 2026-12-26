import "server-only";
import { migrateMailboxSettings } from "../microsoft/mailbox-settings.mjs";

import crypto from "node:crypto";
import type { getSessionUser } from "@/lib/auth/auth-store";
import { getDb, randomId } from "@/lib/database/assets-db";
import { AssetManagementConflictError, AssetManagementError, migrateAssetManagementSchema } from "@/lib/assets/asset-management";
import { assetTypes, repairCurrencies } from "@/lib/assets/asset-specs";
import { repairCurrencySql } from "@/core/database/migrations/repair-currency";
import { queueTeamsAlert } from '@/lib/microsoft/microsoft-integration';

type SessionUser = NonNullable<ReturnType<typeof getSessionUser>>;
type StocktakeActor = Pick<SessionUser, "companyId" | "id">;
const observationActions = new Set(["keep", "add", "repair", "dispose", "investigate"]);
const observationClasses = new Set(["registered", "needs_add", "unexpected", "unclear", "duplicate"]);

function company(actor: StocktakeActor) {
  if (!actor.companyId) throw new AssetManagementError("Organisation context is required.");
  return actor.companyId;
}

function clean(value: unknown, limit = 500) {
  const result = typeof value === "string" ? value.trim() : "";
  if (result.length > limit) throw new AssetManagementError(`Text must be ${limit} characters or fewer.`);
  return result;
}

function expectedVersion(value: unknown) {
  if (!Number.isInteger(value) || Number(value) < 1) {
    throw new AssetManagementError("Refresh the record before saving it.");
  }
  return Number(value);
}

function audit(actor: StocktakeActor, action: string, entityType: string, entityId: string, next: unknown, previous?: unknown) {
  getDb().prepare(`insert into asset_audit_logs
    (id,company_id,actor_user_id,action,entity_type,entity_id,previous_values,new_values,created_at)
    values (?,?,?,?,?,?,?,?,?)`).run(
      randomId("asset_audit"), company(actor), actor.id, action, entityType, entityId,
      previous == null ? null : JSON.stringify(previous), JSON.stringify(next), new Date().toISOString(),
    );
}

export function notifyOwners(companyId: string, kind: string, title: string, body: string, href: string, dedupeKey: string) {
  const database = getDb();
  const settings = database.prepare(`select in_app_alerts_enabled as inApp, email_alerts_enabled as email
    from companies where id=?`).get(companyId) as { inApp: number; email: number } | undefined;
  const owners = database.prepare(`select id,email from users
    where company_id=? and role in ('company_admin','lead') and status='active'`).all(companyId) as Array<{ id: string; email: string }>;
  for (const owner of owners) {
    const notificationId = randomId("notification");
    if (settings?.inApp !== 0) {
      const inserted = database.prepare(`insert or ignore into asset_notifications
        (id,company_id,recipient_user_id,kind,title,body,href,dedupe_key,created_at)
        values (?,?,?,?,?,?,?,?,?)`).run(notificationId, companyId, owner.id, kind, title, body, href, `${dedupeKey}:${owner.id}`, new Date().toISOString());
      if (!inserted.changes) continue;
    }
    if (settings?.email !== 0 && owner.email) {
      database.prepare(`insert into asset_notification_outbox
        (id,company_id,notification_id,recipient_email,subject,body,status,next_attempt_at,created_at)
        values (?,?,?,?,?,?,'pending',?,?)`).run(
          randomId("outbox"), companyId, notificationId, owner.email, title, body,
          new Date().toISOString(), new Date().toISOString(),
        );
    }
  }
  queueTeamsAlert(companyId, title, body, href, dedupeKey);
}

export function createOperationalAlert(actor: SessionUser, kind: string, title: string, body: string, href: string, dedupeKey: string) {
  notifyOwners(company(actor), kind, title, body, href, dedupeKey);
}

export function queueOperationalEmail(actor: SessionUser, recipientEmail: string, subject: string, body: string, mailKind: "" | "onboarding" | "offboarding" = "") {
  const companyId = company(actor);
  migrateMailboxSettings(getDb());
  getDb().prepare(`insert into asset_notification_outbox
    (id,company_id,recipient_email,subject,body,status,next_attempt_at,created_at,mail_kind)
    values (?,?,?,?,?,'pending',?,?,?)`).run(randomId("outbox"), companyId, recipientEmail, subject, body, new Date().toISOString(), new Date().toISOString(), mailKind);
}

export function listOperations(actor: SessionUser) {
  migrateAssetManagementSchema();
  const companyId = company(actor);
  const database = getDb();
  return {
    assets: database.prepare(`select id,name as assetTag,type as assetType,coalesce(brand,'') as brand,
      coalesce(model,'') as model,upper(coalesce(barcode,'')) as barcode,
      upper(coalesce(serial_number,'')) as serialNumber,status,coalesce(location,'') as location
      from assets where company_id=? and status not in ('Retired','Disposed','Decommissioned') order by lower(name)`).all(companyId),
    stocktakes: database.prepare(`select stocktakes.id,stocktakes.name,stocktakes.location,stocktakes.status,
      stocktakes.started_at as startedAt,stocktakes.completed_at as completedAt,stocktakes.updated_at as updatedAt,stocktakes.version,
      count(items.id) as total,sum(case when items.result='found' then 1 else 0 end) as found,
      sum(case when items.result='missing' then 1 else 0 end) as missing,
      (select coalesce(sum(quantity),0) from asset_stocktake_observations observations where observations.stocktake_id=stocktakes.id) as observed,
      (select count(*) from asset_stocktake_observations observations where observations.stocktake_id=stocktakes.id and observations.classification='needs_add') as needsAdd,
      (select count(*) from asset_stocktake_observations observations where observations.stocktake_id=stocktakes.id and observations.classification='unclear') as unclear,
      exists(select 1 from asset_stocktake_photo_batches batches where batches.stocktake_id=stocktakes.id and (
        batches.status in ('queued','processing') or
        (batches.status='draft' and exists(select 1 from asset_stocktake_photos photos where photos.batch_id=batches.id))
      )) as photoBusy
      from asset_stocktakes stocktakes left join asset_stocktake_items items on items.stocktake_id=stocktakes.id
      where stocktakes.company_id=? group by stocktakes.id order by datetime(stocktakes.updated_at) desc`).all(companyId),
    stocktakeItems: database.prepare(`select items.id,items.stocktake_id as stocktakeId,items.asset_id as assetId,
      assets.name as assetTag,upper(coalesce(assets.barcode,'')) as barcode,upper(coalesce(assets.serial_number,'')) as serialNumber,
      items.expected_location as expectedLocation,items.result,coalesce(items.notes,'') as notes,
      items.scanned_at as scannedAt,items.version
      from asset_stocktake_items items join assets on assets.id=items.asset_id
      where items.company_id=? order by lower(assets.name)`).all(companyId),
    observations: database.prepare(`select observations.id,observations.client_id as clientId,
      observations.stocktake_id as stocktakeId,observations.sequence_number as sequenceNumber,observations.source,
      coalesce(observations.photo_id,'') as photoId,upper(coalesce(observations.scanned_code,'')) as scannedCode,
      coalesce(observations.asset_id,'') as assetId,coalesce(observations.device_type,'') as deviceType,
      coalesce(observations.brand,'') as brand,coalesce(observations.model,'') as model,
      upper(coalesce(observations.serial_number,'')) as serialNumber,observations.quantity,observations.classification,
      coalesce(observations.intended_action,'') as intendedAction,coalesce(observations.notes,'') as notes,
      observations.reviewed_at as reviewedAt,observations.captured_at as capturedAt,observations.version,
      coalesce(assets.name,'') as assetTag,coalesce(assets.status,'') as assetStatus,
      coalesce(assets.location,'') as assetLocation,coalesce(photos.confidence,0) as confidence,
      coalesce(photos.error,'') as photoError,coalesce(photos.raw_text,'') as rawText,photos.processed_at as processedAt
      from asset_stocktake_observations observations
      left join assets on assets.id=observations.asset_id
      left join asset_stocktake_photos photos on photos.id=observations.photo_id
      where observations.company_id=? order by observations.stocktake_id,observations.sequence_number`).all(companyId),
    stocktakeHistory: database.prepare(`select observations.asset_id as assetId,stocktakes.id as stocktakeId,
      stocktakes.name,stocktakes.location,stocktakes.completed_at as completedAt,observations.classification
      from asset_stocktake_observations observations join asset_stocktakes stocktakes on stocktakes.id=observations.stocktake_id
      where observations.company_id=? and observations.asset_id is not null and stocktakes.status='completed'
      order by datetime(stocktakes.completed_at) desc`).all(companyId),
    deviceHistory: database.prepare(`select asset_id as assetId,kind,summary,occurredAt from (
      select allocations.asset_id,'assignment' as kind,
        case when allocations.returned_at is null then 'Assigned to '||employees.full_name else 'Returned by '||employees.full_name end as summary,
        coalesce(allocations.returned_at,allocations.assigned_at) as occurredAt
        from asset_allocations allocations join asset_employees employees on employees.id=allocations.employee_id
        where allocations.company_id=?
      union all
      select repairs.asset_id,'repair',repairs.title||' · '||replace(repairs.status,'_',' '),repairs.updated_at
        from asset_repairs repairs where repairs.company_id=?
      union all
      select logs.entity_id,'audit',replace(logs.action,'_',' '),logs.created_at
        from asset_audit_logs logs where logs.company_id=? and logs.entity_type='asset'
    ) order by datetime(occurredAt) desc limit 1000`).all(companyId, companyId, companyId),
    referenceData: {
      locations: database.prepare(`select name from company_reference_items where company_id=? and type='location' order by lower(name)`).pluck().all(companyId),
      brands: database.prepare(`select name from company_reference_items where company_id=? and type='brand' order by lower(name)`).pluck().all(companyId),
      models: database.prepare(`select distinct name from company_reference_items where company_id=? and type='model' order by lower(name)`).pluck().all(companyId),
      assetTypes: [...assetTypes],
    },
    repairs: database.prepare(`select repairs.id,repairs.asset_id as assetId,assets.name as assetTag,repairs.title,
      repairs.issue_description as issueDescription,coalesce(repairs.vendor,'') as vendor,repairs.cost_minor as costMinor,${repairCurrencySql("repairs")} as currency,
      repairs.status,repairs.opened_at as openedAt,repairs.resolved_at as resolvedAt,repairs.updated_at as updatedAt,repairs.version
      from asset_repairs repairs join assets on assets.id=repairs.asset_id where repairs.company_id=?
      order by case when repairs.status in ('repaired','not_repairable') then 1 else 0 end,datetime(repairs.updated_at) desc`).all(companyId),
    repairEvents: database.prepare(`select events.id,events.repair_id as repairId,events.previous_status as previousStatus,
      events.next_status as nextStatus,coalesce(events.notes,'') as notes,events.created_at as createdAt,
      trim(coalesce(users.first_name,'')||' '||coalesce(users.last_name,'')) as actorName
      from asset_repair_events events left join users on users.id=events.actor_user_id
      where events.company_id=? order by datetime(events.created_at) desc`).all(companyId),
    handovers: database.prepare(`select handovers.id,handovers.allocation_id as allocationId,assets.name as assetTag,
      employees.full_name as employeeName,coalesce(employees.work_email,'') as employeeEmail,
      case when handovers.status='pending' and allocations.returned_at is not null then 'returned' else handovers.status end as status,
      handovers.expires_at as expiresAt,coalesce(handovers.typed_name,'') as typedName,
      coalesce(handovers.dispute_reason,'') as disputeReason,handovers.responded_at as respondedAt,
      coalesce(handovers.witness_notes,'') as witnessNotes,handovers.version
      from asset_handovers handovers join asset_allocations allocations on allocations.id=handovers.allocation_id
      join assets on assets.id=allocations.asset_id join asset_employees employees on employees.id=handovers.employee_id
      where handovers.company_id=? order by datetime(handovers.updated_at) desc`).all(companyId),
    notifications: database.prepare(`select id,kind,title,body,details_json as detailsJson,coalesce(href,'') as href,read_at as readAt,created_at as createdAt
      from asset_notifications where company_id=? and (recipient_user_id=? or recipient_user_id is null)
      and coalesce((select in_app_alerts_enabled from companies where id=?),1)=1
      order by datetime(created_at) desc limit 100`).all(companyId, actor.id, companyId),
  };
}

export function createStocktake(input: Record<string, unknown>, actor: SessionUser) {
  migrateAssetManagementSchema();
  const companyId = company(actor);
  const name = clean(input.name, 120);
  const location = clean(input.location, 120);
  if (!name || !location) throw new AssetManagementError("Campaign name and location are required.");
  const database = getDb();
  const registeredLocation = database.prepare(`select 1 from company_reference_items
    where company_id=? and type='location' and name=? collate nocase`).get(companyId, location);
  if (!registeredLocation) throw new AssetManagementError("Choose a location configured in Administration.");
  const id = randomId("stocktake");
  const now = new Date().toISOString();
  return database.transaction(() => {
    database.prepare(`insert into asset_stocktakes
      (id,company_id,name,location,status,created_by,created_at,updated_at) values (?,?,?,?,'draft',?,?,?)`)
      .run(id, companyId, name, location, actor.id, now, now);
    const assets = database.prepare(`select id,coalesce(location,'') as location from assets
      where company_id=? and lower(coalesce(location,''))=lower(?) and status not in ('Retired','Disposed','Decommissioned')`).all(companyId, location) as Array<{ id: string; location: string }>;
    const insert = database.prepare(`insert into asset_stocktake_items
      (id,company_id,stocktake_id,asset_id,expected_location,result) values (?,?,?,?,?,'pending')`);
    for (const asset of assets) insert.run(randomId("stocktake_item"), companyId, id, asset.id, asset.location);
    audit(actor, "stocktake_created", "stocktake", id, { name, location, assets: assets.length });
    return { id, version: 1, assets: assets.length };
  })();
}

export function startStocktake(input: Record<string, unknown>, actor: SessionUser) {
  return updateStocktake(input, actor, "draft", "in_progress");
}

function updateStocktake(input: Record<string, unknown>, actor: SessionUser, from: string, to: string) {
  const companyId = company(actor);
  const id = clean(input.id);
  const version = expectedVersion(input.expectedVersion);
  const now = new Date().toISOString();
  const result = getDb().prepare(`update asset_stocktakes set status=?,${to === "in_progress" ? "started_at" : "completed_at"}=?,
    updated_at=?,version=version+1 where id=? and company_id=? and status=? and version=?`)
    .run(to, now, now, id, companyId, from, version);
  if (!result.changes) {
    const current = getDb().prepare(`select id,status,version,updated_at as updatedAt from asset_stocktakes where id=? and company_id=?`).get(id, companyId) as Record<string, unknown>;
    throw new AssetManagementConflictError(current || {});
  }
  audit(actor, `stocktake_${to}`, "stocktake", id, { status: to });
  return { id, version: version + 1 };
}

export function scanStocktake(input: Record<string, unknown>, actor: SessionUser) {
  return recordStocktakeObservation({ ...input, source: "barcode", clientId: clean(input.clientId) || crypto.randomUUID() }, actor);
}

function matchedAsset(companyId: string, code: string) {
  return getDb().prepare(`select id,name as assetTag,type as deviceType,coalesce(brand,'') as brand,
    coalesce(model,'') as model,upper(coalesce(serial_number,'')) as serialNumber,status,
    coalesce(location,'') as location from assets where company_id=? and
    (name=? collate nocase or coalesce(barcode,'')=? collate nocase or coalesce(serial_number,'')=? collate nocase)`)
    .get(companyId, code, code, code) as { id: string; assetTag: string; deviceType: string; brand: string; model: string; serialNumber: string; status: string; location: string } | undefined;
}

export function recordStocktakeObservation(input: Record<string, unknown>, actor: StocktakeActor) {
  migrateAssetManagementSchema();
  const companyId = company(actor);
  const stocktakeId = clean(input.id);
  const clientId = clean(input.clientId, 100);
  const source = clean(input.source) || "barcode";
  if (!clientId || !["photo", "barcode", "count"].includes(source)) throw new AssetManagementError("A valid capture identifier and source are required.");
  const database = getDb();
  const existing = database.prepare(`select id,sequence_number as sequenceNumber from asset_stocktake_observations
    where company_id=? and client_id=?`).get(companyId, clientId);
  if (existing) return existing;
  const campaign = database.prepare(`select id,location,status from asset_stocktakes where id=? and company_id=?`)
    .get(stocktakeId, companyId) as { id: string; location: string; status: string } | undefined;
  if (!campaign || campaign.status !== "in_progress") throw new AssetManagementError("Start the stocktake before capturing inventory.");
  const code = clean(input.code, 200).toUpperCase();
  const asset = code ? matchedAsset(companyId, code) : undefined;
  const deviceType = asset?.deviceType || clean(input.deviceType, 100);
  const quantity = Number(input.quantity || 1);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000) throw new AssetManagementError("Quantity must be a whole number from 1 to 10,000.");
  if ((asset || code) && quantity !== 1) throw new AssetManagementError("Serialized or barcoded devices must be counted individually.");
  if (source === "count" && !assetTypes.includes(deviceType as (typeof assetTypes)[number])) throw new AssetManagementError("Choose a valid device type.");
  const duplicate = database.prepare(`select 1 from asset_stocktake_observations where stocktake_id=? and
    ((? is not null and asset_id=?) or (?!='' and scanned_code=? collate nocase)) limit 1`)
    .get(stocktakeId, asset?.id || null, asset?.id || null, code, code);
  const classification = duplicate ? "duplicate" : asset ? (asset.location.toLowerCase() === campaign.location.toLowerCase() ? "registered" : "unexpected") : "needs_add";
  const intendedAction = duplicate ? "investigate" : asset ? "keep" : source === "count" ? clean(input.intendedAction) : null;
  if (intendedAction && !observationActions.has(intendedAction)) throw new AssetManagementError("Choose a valid intended action.");
  const now = new Date().toISOString();
  const capturedAt = clean(input.capturedAt) || now;
  const photoId = clean(input.photoId) || null;
  const id = randomId("stocktake_observation");
  return database.transaction(() => {
    const sequenceNumber = Number(database.prepare(`select coalesce(max(sequence_number),0)+1 from asset_stocktake_observations where stocktake_id=?`).pluck().get(stocktakeId));
    database.prepare(`insert into asset_stocktake_observations
      (id,client_id,company_id,stocktake_id,sequence_number,source,photo_id,scanned_code,asset_id,device_type,brand,model,
       serial_number,quantity,classification,intended_action,notes,captured_at,created_by,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        id,clientId,companyId,stocktakeId,sequenceNumber,source,photoId,code || null,asset?.id || null,deviceType || null,
        asset?.brand || clean(input.brand,100) || null,asset?.model || clean(input.model,100) || null,
        asset?.serialNumber || null,quantity,classification,intendedAction,clean(input.notes,1000) || null,capturedAt,actor.id,now,now,
      );
    if (asset && !duplicate) recordStocktakeCode({ id: stocktakeId, code: asset.serialNumber || asset.assetTag }, actor);
    audit(actor, "stocktake_observation_created", "stocktake", stocktakeId, { id, source, quantity, classification });
    return { id, sequenceNumber };
  })();
}

export function updateStocktakeObservation(input: Record<string, unknown>, actor: SessionUser) {
  migrateAssetManagementSchema();
  const companyId = company(actor);
  const id = clean(input.observationId || input.id);
  const version = expectedVersion(input.expectedVersion);
  const row = getDb().prepare(`select observations.*,stocktakes.status as stocktake_status from asset_stocktake_observations observations
    join asset_stocktakes stocktakes on stocktakes.id=observations.stocktake_id where observations.id=? and observations.company_id=?`)
    .get(id, companyId) as Record<string, unknown> | undefined;
  if (!row || row.stocktake_status !== "in_progress") throw new AssetManagementError("This stocktake observation can no longer be changed.");
  const classification = clean(input.classification) || String(row.classification);
  const intendedAction = clean(input.intendedAction);
  const deviceType = clean(input.deviceType, 100);
  const quantity = Number(input.quantity || 1);
  if (!observationClasses.has(classification)) throw new AssetManagementError("Choose a valid observation result.");
  if (!observationActions.has(intendedAction)) throw new AssetManagementError("Choose what should happen to this item.");
  if (classification !== "unclear" && !assetTypes.includes(deviceType as (typeof assetTypes)[number])) throw new AssetManagementError("Choose a valid device type.");
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000) throw new AssetManagementError("Quantity must be a whole number from 1 to 10,000.");
  if ((row.asset_id || row.scanned_code) && quantity !== 1) throw new AssetManagementError("Serialized or barcoded devices must be counted individually.");
  const now = new Date().toISOString();
  const result = getDb().prepare(`update asset_stocktake_observations set device_type=?,brand=?,model=?,serial_number=?,quantity=?,
    classification=?,intended_action=?,notes=?,reviewed_at=?,updated_at=?,version=version+1 where id=? and company_id=? and version=?`).run(
      deviceType || null,clean(input.brand,100)||null,clean(input.model,100)||null,clean(input.serialNumber,100).toUpperCase()||null,
      quantity,classification,intendedAction,clean(input.notes,1000)||null,now,now,id,companyId,version,
    );
  if (!result.changes) throw new AssetManagementConflictError(row);
  audit(actor, "stocktake_observation_reviewed", "stocktake", String(row.stocktake_id), { id, classification, intendedAction, quantity });
  return { id, version: version + 1 };
}

export function recordStocktakeCode(input: Record<string, unknown>, actor: StocktakeActor) {
  const companyId = company(actor);
  const stocktakeId = clean(input.id);
  const code = clean(input.code, 200).toUpperCase();
  if (!code) throw new AssetManagementError("Scan or enter an asset tag, barcode, or serial number.");
  const database = getDb();
  const campaign = database.prepare(`select id,location,status from asset_stocktakes where id=? and company_id=?`).get(stocktakeId, companyId) as { id: string; location: string; status: string } | undefined;
  if (!campaign || campaign.status !== "in_progress") throw new AssetManagementError("Start the stocktake before scanning.");
  const asset = database.prepare(`select id,name,coalesce(location,'') as location from assets where company_id=?
    and (lower(name)=lower(?) or lower(coalesce(barcode,''))=lower(?) or lower(coalesce(serial_number,''))=lower(?))`).get(companyId, code, code, code) as { id: string; name: string; location: string } | undefined;
  if (!asset) throw new AssetManagementError("No asset matches that tag, barcode, or serial number.");
  const now = new Date().toISOString();
  database.prepare(`insert into asset_stocktake_items
    (id,company_id,stocktake_id,asset_id,expected_location,result,notes,scanned_by,scanned_at)
    values (?,?,?,?,?,'found',?,?,?) on conflict(stocktake_id,asset_id) do update set result='found',
    notes=excluded.notes,scanned_by=excluded.scanned_by,scanned_at=excluded.scanned_at,version=version+1`)
    .run(randomId("stocktake_item"), companyId, stocktakeId, asset.id, asset.location,
      asset.location.toLowerCase() === campaign.location.toLowerCase() ? null : `Found at ${campaign.location}; registered at ${asset.location || "no location"}.`, actor.id, now);
  database.prepare(`update asset_stocktakes set updated_at=?,version=version+1 where id=?`).run(now, stocktakeId);
  audit(actor, "stocktake_asset_found", "stocktake", stocktakeId, { assetId: asset.id, assetTag: asset.name });
  return { assetId: asset.id, assetTag: asset.name };
}

export function completeStocktake(input: Record<string, unknown>, actor: SessionUser) {
  migrateAssetManagementSchema();
  const companyId = company(actor);
  const id = clean(input.id);
  const version = expectedVersion(input.expectedVersion);
  const database = getDb();
  const activePhotos = database.prepare(`select count(*) from asset_stocktake_photo_batches batches
    where batches.company_id=? and batches.stocktake_id=? and (
      batches.status in ('queued','processing') or
      (batches.status='draft' and exists(select 1 from asset_stocktake_photos photos where photos.batch_id=batches.id))
    )`).pluck().get(companyId, id) as number;
  if (activePhotos) throw new AssetManagementError("Finish or remove the pending photo batch before completing this stocktake.");
  const pendingReview = database.prepare(`select count(*) from asset_stocktake_observations
    where company_id=? and stocktake_id=? and reviewed_at is null`).pluck().get(companyId, id) as number;
  if (pendingReview) throw new AssetManagementError(`Review all captured items before completing this stocktake. ${pendingReview} remaining.`);
  return database.transaction(() => {
    database.prepare(`update asset_stocktake_items set result='missing',version=version+1
      where company_id=? and stocktake_id=? and result='pending'`).run(companyId, id);
    const result = updateStocktake({ id, expectedVersion: version }, actor, "in_progress", "completed");
    const expected = database.prepare(`select count(*) as total,sum(case when result='missing' then 1 else 0 end) as missing
      from asset_stocktake_items where company_id=? and stocktake_id=?`).get(companyId, id) as { total: number; missing: number };
    const observed = database.prepare(`select coalesce(sum(quantity),0) as observed,
      sum(case when classification='needs_add' then quantity else 0 end) as needsAdd,
      sum(case when classification='unclear' then quantity else 0 end) as unclear
      from asset_stocktake_observations where company_id=? and stocktake_id=?`).get(companyId, id) as { observed: number; needsAdd: number; unclear: number };
    const totals = { ...expected, ...observed };
    notifyOwners(companyId, "stocktake", "Stocktake completed", `${totals.missing || 0} of ${totals.total} assets were not found.`, "/stocktakes", `stocktake-complete:${id}`);
    return { ...result, ...totals };
  })();
}

export function openRepair(input: Record<string, unknown>, actor: SessionUser) {
  migrateAssetManagementSchema();
  const companyId = company(actor);
  const assetId = clean(input.assetId);
  const title = clean(input.title, 120);
  const issue = clean(input.issueDescription, 2000);
  if (!assetId || !title || !issue) throw new AssetManagementError("Asset, title, and issue description are required.");
  const database = getDb();
  const asset = database.prepare(`select id,name,status from assets where id=? and company_id=?`).get(assetId, companyId) as { id: string; name: string; status: string } | undefined;
  if (!asset) throw new AssetManagementError("Asset not found.");
  if (asset.status === "Assigned") throw new AssetManagementError("Return the asset before opening a repair.");
  if (["Retired", "Disposed", "Decommissioned"].includes(asset.status)) throw new AssetManagementError("A retired asset cannot be repaired.");
  const now = new Date().toISOString();
  const id = randomId("repair");
  database.transaction(() => {
    database.prepare(`insert into asset_repairs
      (id,company_id,asset_id,title,issue_description,status,opened_by,opened_at,updated_at)
      values (?,?,?,?,?,'open',?,?,?)`).run(id, companyId, assetId, title, issue, actor.id, now, now);
    database.prepare(`insert into asset_repair_events
      (id,company_id,repair_id,actor_user_id,next_status,notes,created_at) values (?,?,?,?,?,?,?)`)
      .run(randomId("repair_event"), companyId, id, actor.id, "open", issue, now);
    const changed = database.prepare(`update assets set status='In Repair',updated_by=?,updated_at=?,version=version+1
      where id=? and company_id=? and status not in ('Assigned','Retired','Disposed','Decommissioned')`)
      .run(actor.id, now, assetId, companyId);
    if (!changed.changes) throw new AssetManagementError("The asset status changed. Review it before opening a repair.");
    audit(actor, "repair_opened", "repair", id, { assetId, title });
  })();
  notifyOwners(companyId, "repair", `Repair opened: ${asset.name}`, title, "/repairs", `repair-open:${id}`);
  return { id, version: 1 };
}

export function updateRepair(input: Record<string, unknown>, actor: SessionUser) {
  const companyId = company(actor);
  const id = clean(input.id);
  const version = expectedVersion(input.expectedVersion);
  const status = clean(input.status);
  const valid = new Set(["open", "diagnosing", "waiting", "repaired", "not_repairable"]);
  if (!valid.has(status)) throw new AssetManagementError("Choose a valid repair status.");
  const vendor = clean(input.vendor, 120);
  const notes = clean(input.notes, 2000);
  const cost = Number(input.cost || 0);
  if (!Number.isFinite(cost) || cost < 0 || cost > 10_000_000) throw new AssetManagementError("Enter a valid repair cost.");
  const database = getDb();
  const repair = database.prepare(`select id,asset_id as assetId,status,coalesce(vendor,'') as vendor,cost_minor as costMinor,${repairCurrencySql("asset_repairs")} as currency,version from asset_repairs where id=? and company_id=?`).get(id, companyId) as { id: string; assetId: string; status: string; vendor: string; costMinor: number; currency: string; version: number } | undefined;
  if (!repair || repair.version !== version) throw new AssetManagementConflictError(repair || {});
  if (["repaired", "not_repairable"].includes(repair.status)) throw new AssetManagementError("Completed repair records cannot be changed.");
  const currency = clean(input.currency).toUpperCase() || repair.currency;
  if (currency !== repair.currency && !repairCurrencies.some((item) => item.code === currency)) throw new AssetManagementError("Choose a valid repair currency.");
  const now = new Date().toISOString();
  database.transaction(() => {
    const changed = database.prepare(`update asset_repairs set status=?,vendor=?,cost_minor=?,currency=?,resolved_at=?,updated_at=?,version=version+1
      where id=? and company_id=? and version=?`).run(status, vendor || null, Math.round(cost * 100), currency, ["repaired", "not_repairable"].includes(status) ? now : null, now, id, companyId, version);
    if (!changed.changes) throw new AssetManagementConflictError({ id, version: version + 1 });
    database.prepare(`insert into asset_repair_events
      (id,company_id,repair_id,actor_user_id,previous_status,next_status,notes,created_at) values (?,?,?,?,?,?,?,?)`)
      .run(randomId("repair_event"), companyId, id, actor.id, repair.status, status, notes || null, now);
    if (status === "repaired") database.prepare(`update assets set status='Available',updated_by=?,updated_at=?,version=version+1
      where id=? and company_id=? and status not in ('Retired','Disposed','Decommissioned')`).run(actor.id, now, repair.assetId, companyId);
    audit(actor, "repair_status_changed", "repair", id, { status, vendor, costMinor: Math.round(cost * 100), currency }, { status: repair.status, vendor: repair.vendor, costMinor: repair.costMinor, currency: repair.currency });
  })();
  if (["repaired", "not_repairable"].includes(status)) notifyOwners(companyId, "repair", "Repair closed", `Repair status: ${status.replaceAll("_", " ")}.`, "/repairs", `repair-closed:${id}`);
  return { id, version: version + 1 };
}

export function markNotificationRead(input: Record<string, unknown>, actor: SessionUser) {
  const companyId = company(actor);
  const id = clean(input.id);
  const result = getDb().prepare(`update asset_notifications set read_at=coalesce(read_at,?)
    where id=? and company_id=? and (recipient_user_id=? or recipient_user_id is null)`)
    .run(new Date().toISOString(), id, companyId, actor.id);
  if (!result.changes) throw new AssetManagementError("Notification not found.");
  return { id };
}

export function generateWarrantyNotifications() {
  migrateAssetManagementSchema();
  const database = getDb();
  const companies = database.prepare(`select id,warranty_reminder_days as days from companies where status='active'`).all() as Array<{ id: string; days: string }>;
  let generated = 0;
  for (const item of companies) {
    for (const days of item.days.split(",").map(Number).filter((day) => Number.isInteger(day))) {
      const date = new Date();
      date.setUTCDate(date.getUTCDate() + days);
      const due = date.toISOString().slice(0, 10);
      const assets = database.prepare(`select id,name,warranty_end_date as warrantyEndDate from assets
        where company_id=? and warranty_end_date=? and status not in ('Retired','Disposed','Decommissioned')`).all(item.id, due) as Array<{ id: string; name: string; warrantyEndDate: string }>;
      for (const asset of assets) {
        notifyOwners(item.id, "warranty", `Warranty expires in ${days} days`, `${asset.name} warranty ends ${asset.warrantyEndDate}.`, `/assets/${asset.id}`, `warranty:${asset.id}:${due}:${days}`);
        generated++;
      }
    }
  }
  return generated;
}

export function createHandover(allocationId: string, actor: SessionUser) {
  migrateAssetManagementSchema();
  const companyId = company(actor);
  const database = getDb();
  const assignment = database.prepare(`select allocations.id,allocations.employee_id as employeeId,employees.work_email as email
    from asset_allocations allocations join asset_employees employees on employees.id=allocations.employee_id
    where allocations.id=? and allocations.company_id=? and allocations.returned_at is null`).get(allocationId, companyId) as { id: string; employeeId: string; email: string | null } | undefined;
  if (!assignment) throw new AssetManagementError("Active allocation not found.");
  const token = crypto.randomBytes(32).toString("base64url");
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const now = new Date();
  const expires = new Date(now.getTime() + 7 * 86400000).toISOString();
  const id = randomId("handover");
  database.prepare(`insert into asset_handovers
    (id,company_id,allocation_id,employee_id,token_hash,expires_at,status,created_at,updated_at)
    values (?,?,?,?,?,?,'pending',?,?) on conflict(company_id,allocation_id) do update set
    token_hash=excluded.token_hash,expires_at=excluded.expires_at,status='pending',typed_name=null,dispute_reason=null,
    responded_at=null,witnessed_by=null,witness_notes=null,updated_at=excluded.updated_at,version=version+1`)
    .run(id, companyId, allocationId, assignment.employeeId, tokenHash, expires, now.toISOString(), now.toISOString());
  audit(actor, "handover_requested", "allocation", allocationId, { expiresAt: expires, hasEmail: Boolean(assignment.email) });
  return { token, expiresAt: expires, email: assignment.email || "" };
}

const activeLegacyAllocation = `exists (select 1 from asset_allocations a where a.company_id=asset_handovers.company_id
  and a.id=asset_handovers.allocation_id and a.returned_at is null)`;

export function witnessHandover(input: Record<string, unknown>, actor: SessionUser) {
  const companyId = company(actor);
  const id = clean(input.id);
  const version = expectedVersion(input.expectedVersion);
  const typedName = clean(input.typedName, 120);
  const notes = clean(input.notes, 1000);
  if (!typedName || !notes) throw new AssetManagementError("Employee name and witness notes are required.");
  const now = new Date().toISOString();
  const changed = getDb().prepare(`update asset_handovers set status='witnessed',typed_name=?,witness_notes=?,witnessed_by=?,
    responded_at=?,updated_at=?,token_hash=null,version=version+1 where id=? and company_id=? and status='pending' and version=? and ${activeLegacyAllocation}`)
    .run(typedName, notes, actor.id, now, now, id, companyId, version);
  if (!changed.changes) throw new AssetManagementConflictError({ id });
  audit(actor, "handover_witnessed", "handover", id, { typedName, notes });
  return { id, version: version + 1 };
}

export function getPublicHandover(token: string) {
  migrateAssetManagementSchema();
  const hash = crypto.createHash("sha256").update(token).digest("hex");
  const row = getDb().prepare(`select handovers.id,handovers.status,handovers.expires_at as expiresAt,
    handovers.company_id as companyId,employees.full_name as employeeName,assets.name as assetTag,assets.type as assetType,
    allocations.assigned_at as assignedAt,coalesce(allocations.accessories_issued,'') as accessories,
    coalesce(allocations.handover_notes,'') as notes
    from asset_handovers handovers join asset_allocations allocations on allocations.id=handovers.allocation_id
    join asset_employees employees on employees.id=handovers.employee_id join assets on assets.id=allocations.asset_id
    where handovers.token_hash=? and allocations.company_id=handovers.company_id and allocations.returned_at is null`).get(hash) as Record<string, string> | undefined;
  if (!row || row.status !== "pending" || row.expiresAt < new Date().toISOString()) throw new AssetManagementError("This handover link is invalid or has expired.");
  return row;
}

export function respondToHandover(token: string, input: Record<string, unknown>) {
  const handover = getPublicHandover(token);
  const decision = clean(input.decision);
  const typedName = clean(input.typedName, 120);
  const reason = clean(input.reason, 1000);
  if (!typedName) throw new AssetManagementError("Type your full name to confirm your response.");
  if (!['accepted', 'disputed'].includes(decision)) throw new AssetManagementError("Choose accept or dispute.");
  if (decision === 'disputed' && !reason) throw new AssetManagementError("Explain what is incorrect.");
  const now = new Date().toISOString();
  const changed = getDb().prepare(`update asset_handovers set status=?,typed_name=?,dispute_reason=?,responded_at=?,
    updated_at=?,token_hash=null,version=version+1 where id=? and status='pending' and ${activeLegacyAllocation}`)
    .run(decision, typedName, reason || null, now, now, handover.id);
  if (!changed.changes) throw new AssetManagementError("This handover has already been completed.");
  if (decision === "disputed") notifyOwners(String(handover.companyId), "handover", `Handover disputed: ${handover.assetTag}`, reason, "/handovers", `handover-disputed:${handover.id}`);
  return { status: decision };
}
