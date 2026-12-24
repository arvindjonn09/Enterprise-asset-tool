import "server-only";

import path from "node:path";
import { mkdir, rm, unlink, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { createWorker, PSM, type Worker } from "tesseract.js";
import englishData from "@tesseract.js-data/eng";
import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  HybridBinarizer,
  MultiFormatOneDReader,
  RGBLuminanceSource,
} from "@zxing/library";
import type { getSessionUser } from "@/lib/auth/auth-store";
import { getDb, randomId } from "@/lib/database/assets-db";
import { resolveWritableDataDir } from "@/lib/database/db-path";
import { AssetManagementError, migrateAssetManagementSchema, saveManagedAsset } from "@/lib/assets/asset-management";
import { recordStocktakeCode, recordStocktakeObservation } from "@/lib/operations/asset-operations";
import { assetTypeRequiresSpecs } from "@/lib/assets/asset-specs";
import { deviceLabelEvidence, lenovoBoxSerials } from "@/lib/operations/device-label";

type SessionUser = NonNullable<ReturnType<typeof getSessionUser>>;
type Processor = Pick<SessionUser, "companyId" | "id">;
type PhotoStatus = "uploaded" | "processing" | "matched" | "unexpected" | "unregistered" | "needs_review" | "duplicate" | "error";
type AssetMatch = { id: string; serial: string; assetTag: string; location: string; status: string; deviceType: string; brand: string; model: string };
type DeviceDetails = { deviceType: string; brand: string; model: string };
type PhotoRow = { id: string; batchId: string; stocktakeId: string; storedName: string; status: PhotoStatus };

const MAX_PHOTOS = 40;
const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
const PHOTO_RETENTION_DAYS = 30;
const runningBatches = new Set<string>();

function company(actor: Processor) {
  if (!actor.companyId) throw new AssetManagementError("Organisation context is required.");
  return actor.companyId;
}

function photoRoot() {
  return path.join(resolveWritableDataDir(), "stocktake-photos");
}

function storedPath(storedName: string) {
  const root = photoRoot();
  const resolved = path.resolve(root, storedName);
  if (!resolved.startsWith(`${path.resolve(root)}${path.sep}`)) throw new Error("Invalid photo storage path.");
  return resolved;
}

function cleanSerial(value: unknown) {
  return typeof value === "string" ? value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 40) : "";
}

function audit(actor: Processor, action: string, entityId: string, values: unknown) {
  getDb().prepare(`insert into asset_audit_logs
    (id,company_id,actor_user_id,action,entity_type,entity_id,new_values,created_at)
    values (?,?,?,?,?,?,?,?)`).run(
      randomId("asset_audit"), company(actor), actor.id, action, "stocktake_photo_batch", entityId,
      JSON.stringify(values), new Date().toISOString(),
    );
}

function requireCampaign(stocktakeId: string, companyId: string) {
  const campaign = getDb().prepare(`select id,location,status from asset_stocktakes where id=? and company_id=?`)
    .get(stocktakeId, companyId) as { id: string; location: string; status: string } | undefined;
  if (!campaign || campaign.status !== "in_progress") throw new AssetManagementError("Start the stocktake before adding photos.");
  return campaign;
}

async function preparePhoto(file: File) {
  if (!(file instanceof File) || !file.size) throw new AssetManagementError("Choose a photo to upload.");
  if (file.size > MAX_PHOTO_BYTES) throw new AssetManagementError("Each photo must be 15 MB or smaller.");
  try {
    const image = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 40_000_000, failOn: "error" });
    const metadata = await image.metadata();
    if (!metadata.format || !["jpeg", "png", "webp", "heif", "tiff"].includes(metadata.format) || (metadata.pages || 1) > 1) {
      throw new Error("Unsupported image format.");
    }
    return await image.rotate().resize({ width: 3200, height: 3200, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 88, mozjpeg: true }).toBuffer();
  } catch (error) {
    if (error instanceof AssetManagementError) throw error;
    throw new AssetManagementError("Upload a valid JPEG, PNG, WebP, HEIC, or TIFF photo.");
  }
}

export async function validateStocktakePhoto(file: File, actor: SessionUser) {
  migrateAssetManagementSchema();
  const companyId = company(actor);
  const image = await sharp(await preparePhoto(file)).resize({ width: 1800, height: 1800, fit: "inside", withoutEnlargement: true })
    .greyscale().normalize().sharpen().png().toBuffer();
  let worker: Worker | undefined;
  try {
    const barcodes = await scanBarcodes(image);
    if (barcodes.length) return { valid: true, evidence: "barcode" };
    worker = await createWorker("eng", 1, { langPath: englishData.langPath, gzip: englishData.gzip, cacheMethod: "none" });
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    const text = (await worker.recognize(image)).data.text.toUpperCase();
    const references = getDb().prepare(`select upper(name) from company_reference_items
      where company_id=? and type in ('brand','model') and length(name)>=3`).pluck().all(companyId) as string[];
    const evidence = deviceLabelEvidence(text, references);
    return { valid: !!evidence, evidence };
  } finally {
    await worker?.terminate().catch(() => undefined);
  }
}

export async function uploadStocktakePhoto(input: { stocktakeId: string; batchId?: string; clientId: string; code?: string; capturedAt?: string; deviceType?: string; brand?: string; model?: string; quantity?: number; file: File }, actor: SessionUser) {
  migrateAssetManagementSchema();
  const companyId = company(actor);
  const stocktakeId = String(input.stocktakeId || "").trim();
  requireCampaign(stocktakeId, companyId);
  const jpeg = await preparePhoto(input.file);

  const database = getDb();
  const now = new Date().toISOString();
  let batchId = String(input.batchId || "").trim();
  if (batchId) {
    const batch = database.prepare(`select id from asset_stocktake_photo_batches
      where id=? and company_id=? and stocktake_id=? and status='draft'`).get(batchId, companyId, stocktakeId);
    if (!batch) throw new AssetManagementError("This photo batch can no longer accept uploads.");
  } else {
    batchId = randomId("stocktake_photos");
    database.prepare(`insert into asset_stocktake_photo_batches
      (id,company_id,stocktake_id,status,created_by,created_at,updated_at) values (?,?,?,'draft',?,?,?)`)
      .run(batchId, companyId, stocktakeId, actor.id, now, now);
  }
  const count = database.prepare(`select count(*) from asset_stocktake_photos where stocktake_id=? and company_id=?`)
    .pluck().get(stocktakeId, companyId) as number;
  if (count >= MAX_PHOTOS) throw new AssetManagementError(`A photo batch can contain up to ${MAX_PHOTOS} photos.`);

  const photoId = randomId("stocktake_photo");
  const storedName = `${companyId}/${batchId}/${photoId}.jpg`;
  const filePath = storedPath(storedName);
  await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  await writeFile(filePath, jpeg, { mode: 0o600 });
  try {
    database.transaction(() => {
      database.prepare(`insert into asset_stocktake_photos
        (id,company_id,batch_id,stocktake_id,file_name,stored_name,mime_type,size_bytes,status,created_at)
        values (?,?,?,?,?,?,?,?,'uploaded',?)`).run(
          photoId, companyId, batchId, stocktakeId, input.file.name.slice(0, 160) || "photo.jpg",
          storedName, "image/jpeg", jpeg.length, now,
        );
      database.prepare(`update asset_stocktake_photo_batches set updated_at=? where id=?`).run(now, batchId);
    })();
    recordStocktakeObservation({ id: stocktakeId, clientId: input.clientId, source: "photo", photoId,
      code: input.code || "", capturedAt: input.capturedAt || now, deviceType: input.deviceType || "",
      brand: input.brand || "", model: input.model || "", quantity: input.quantity || 1 }, actor);
  } catch (error) {
    database.prepare(`delete from asset_stocktake_photos where id=?`).run(photoId);
    await unlink(filePath).catch(() => undefined);
    throw error;
  }
  return { batchId, photoId };
}

export function listStocktakePhotoBatches(stocktakeId: string, actor: SessionUser) {
  migrateAssetManagementSchema();
  const companyId = company(actor);
  requireCampaignOrCompleted(stocktakeId, companyId);
  void cleanupExpiredPhotos(companyId);
  kickStocktakePhotoProcessing(stocktakeId, companyId);
  const database = getDb();
  const batches = database.prepare(`select batches.id,batches.status,coalesce(batches.error,'') as error,
    batches.created_at as createdAt,batches.updated_at as updatedAt,batches.completed_at as completedAt,
    count(photos.id) as total,sum(case when photos.status not in ('uploaded','processing') then 1 else 0 end) as processed
    from asset_stocktake_photo_batches batches left join asset_stocktake_photos photos on photos.batch_id=batches.id
    where batches.company_id=? and batches.stocktake_id=? group by batches.id
    order by datetime(batches.created_at) desc limit 10`).all(companyId, stocktakeId) as Array<Record<string, unknown>>;
  const photos = database.prepare(`select photos.id,photos.batch_id as batchId,photos.file_name as fileName,photos.status,
    coalesce(photos.detected_serial,'') as detectedSerial,coalesce(photos.confidence,0) as confidence,
    coalesce(photos.raw_text,'') as rawText,
    coalesce(photos.error,'') as error,photos.created_at as createdAt,photos.processed_at as processedAt,
    coalesce(assets.name,'') as assetTag,coalesce(assets.location,'') as assetLocation,coalesce(assets.status,'') as assetStatus,
    coalesce(assets.type,observations.device_type,'') as deviceType,coalesce(assets.brand,observations.brand,'') as brand,
    coalesce(assets.model,observations.model,'') as model,coalesce(observations.reviewed_at,'') as reviewedAt
    from asset_stocktake_photos photos left join assets on assets.id=photos.asset_id
    left join asset_stocktake_observations observations on observations.photo_id=photos.id
    where photos.company_id=? and photos.stocktake_id=? order by datetime(photos.created_at)`).all(companyId, stocktakeId) as Array<Record<string, unknown>>;
  return batches.map((batch) => ({
    ...batch,
    processed: Number(batch.processed || 0),
    total: Number(batch.total || 0),
    photos: photos.filter((photo) => photo.batchId === batch.id).map((photo) => ({
      ...photo,
      photoUrl: `/api/stocktake-photos?photoId=${encodeURIComponent(String(photo.id))}`,
    })),
  }));
}

function requireCampaignOrCompleted(stocktakeId: string, companyId: string) {
  const campaign = getDb().prepare(`select id,status from asset_stocktakes where id=? and company_id=?`).get(stocktakeId, companyId);
  if (!campaign) throw new AssetManagementError("Stocktake not found.");
}

export function queueStocktakePhotoBatch(batchId: string, actor: SessionUser) {
  migrateAssetManagementSchema();
  const companyId = company(actor);
  const batch = getDb().prepare(`select id,stocktake_id as stocktakeId from asset_stocktake_photo_batches
    where id=? and company_id=? and status='draft'`).get(batchId, companyId) as { id: string; stocktakeId: string } | undefined;
  if (!batch) throw new AssetManagementError("This photo batch is not ready to process.");
  requireCampaign(batch.stocktakeId, companyId);
  const total = getDb().prepare(`select count(*) from asset_stocktake_photos where batch_id=? and company_id=?`).pluck().get(batchId, companyId) as number;
  if (!total) throw new AssetManagementError("Add at least one photo before processing.");
  const now = new Date().toISOString();
  getDb().prepare(`update asset_stocktake_photo_batches set status='queued',error=null,updated_at=? where id=? and status='draft'`).run(now, batchId);
  audit(actor, "stocktake_photo_batch_queued", batchId, { stocktakeId: batch.stocktakeId, photos: total });
  kickBatch(batchId);
  return { batchId, status: "queued" };
}

export async function deleteStocktakePhoto(photoId: string, actor: SessionUser) {
  migrateAssetManagementSchema();
  const companyId = company(actor);
  const photo = getDb().prepare(`select photos.id,photos.stored_name as storedName,photos.stocktake_id as stocktakeId,
    photos.status,batches.id as batchId,batches.status as batchStatus
    from asset_stocktake_photos photos join asset_stocktake_photo_batches batches on batches.id=photos.batch_id
    where photos.id=? and photos.company_id=? and batches.status in ('draft','completed','failed')`).get(photoId, companyId) as
    { id: string; storedName: string; stocktakeId: string; status: string; batchId: string; batchStatus: string } | undefined;
  if (!photo) throw new AssetManagementError("Wait for photo processing to finish before deleting this photo.");
  getDb().transaction(() => {
    if (photo.batchStatus === "draft") {
      getDb().prepare(`delete from asset_stocktake_observations where photo_id=? and company_id=?`).run(photoId, companyId);
    }
    getDb().prepare(`delete from asset_stocktake_photos where id=? and company_id=?`).run(photoId, companyId);
    getDb().prepare(`update asset_stocktake_photo_batches set updated_at=? where id=?`).run(new Date().toISOString(), photo.batchId);
  })();
  await unlink(storedPath(photo.storedName)).catch(() => undefined);
  audit(actor, "stocktake_photo_deleted", photo.batchId, { photoId, stocktakeId: photo.stocktakeId, status: photo.status });
}

export function getStocktakePhoto(photoId: string, actor: SessionUser) {
  migrateAssetManagementSchema();
  const row = getDb().prepare(`select stored_name as storedName,mime_type as mimeType,file_name as fileName
    from asset_stocktake_photos where id=? and company_id=?`).get(photoId, company(actor)) as { storedName: string; mimeType: string; fileName: string } | undefined;
  if (!row) throw new AssetManagementError("Photo not found.");
  return { ...row, filePath: storedPath(row.storedName) };
}

export function correctStocktakePhoto(photoId: string, serial: string, actor: SessionUser) {
  migrateAssetManagementSchema();
  const companyId = company(actor);
  const normalized = cleanSerial(serial);
  if (normalized.length < 5) throw new AssetManagementError("Enter a valid serial number.");
  const photo = getDb().prepare(`select photos.id,photos.batch_id as batchId,photos.stocktake_id as stocktakeId
    from asset_stocktake_photos photos join asset_stocktake_photo_batches batches on batches.id=photos.batch_id
    join asset_stocktakes stocktakes on stocktakes.id=photos.stocktake_id
    where photos.id=? and photos.company_id=? and photos.status in ('needs_review','unregistered','error')
    and batches.status in ('completed','failed') and stocktakes.status='in_progress'`)
    .get(photoId, companyId) as { id: string; batchId: string; stocktakeId: string } | undefined;
  if (!photo) throw new AssetManagementError("This photo result can no longer be changed.");
  const asset = findAssetBySerial(companyId, normalized);
  const now = new Date().toISOString();
  if (!asset) {
    getDb().prepare(`update asset_stocktake_photos set status='unregistered',detected_serial=?,confidence=100,
      asset_id=null,error=null,processed_at=? where id=?`).run(normalized, now, photoId);
    syncPhotoObservation(photoId, "needs_add", normalized);
    return { status: "unregistered", serial: normalized };
  }
  const result = applyAssetMatch(photo, asset, actor, 100);
  syncPhotoObservation(photoId, result === "unexpected" ? "unexpected" : result === "duplicate" ? "duplicate" : "registered", asset.serial, asset, undefined, true);
  return { status: result, serial: asset.serial, assetTag: asset.assetTag };
}

export function saveStocktakePhotoAsset(photoId: string, input: Record<string, unknown>, actor: SessionUser) {
  migrateAssetManagementSchema();
  const companyId = company(actor);
  const photo = getDb().prepare(`select photos.id,photos.batch_id as batchId,photos.stocktake_id as stocktakeId,
    stocktakes.location from asset_stocktake_photos photos
    join asset_stocktake_photo_batches batches on batches.id=photos.batch_id
    join asset_stocktakes stocktakes on stocktakes.id=photos.stocktake_id
    where photos.id=? and photos.company_id=? and photos.status in ('needs_review','unregistered','error')
    and batches.status in ('completed','failed') and stocktakes.status='in_progress'`)
    .get(photoId, companyId) as { id: string; batchId: string; stocktakeId: string; location: string } | undefined;
  if (!photo) throw new AssetManagementError("This photo result can no longer be updated.");

  const serial = cleanSerial(input.serialNumber);
  if (serial.length < 5) throw new AssetManagementError("Enter a valid serial number.");
  let asset = findAssetBySerial(companyId, serial);
  let created = false;
  if (!asset) {
    const deviceType = String(input.deviceType || "").trim();
    const processor = String(input.processor || "").trim();
    const ram = String(input.ram || "").trim();
    const ssd = String(input.ssd || "").trim();
    if (assetTypeRequiresSpecs(deviceType) && (!processor || !ram || (!ssd && input.storageKnown !== true))) {
      throw new AssetManagementError("Processor, RAM and SSD are required for this device type.");
    }
    saveManagedAsset({
      assetType: deviceType,
      brand: input.brand,
      model: input.model,
      serialNumber: serial,
      processor,
      ram,
      ssd,
      storageDisks:input.storageDisks,
      storageKnown:input.storageKnown,
      assetOwner:input.assetOwner,
      place:input.place,
      location: photo.location,
      status: "Available",
      condition: input.condition || "Good",
      notes: `Added from stocktake photo ${photoId}.`,
    }, actor);
    asset = findAssetBySerial(companyId, serial);
    created = true;
  }
  if (!asset) throw new AssetManagementError("The device could not be added to stock.");
  const status = applyAssetMatch(photo, asset, actor, 100);
  syncPhotoObservation(photoId, status === "unexpected" ? "unexpected" : status === "duplicate" ? "duplicate" : "registered", asset.serial, asset, undefined, true);
  return { created, alreadyListed: !created, status, serial: asset.serial, assetTag: asset.assetTag };
}

export function retryStocktakePhoto(photoId: string, actor: SessionUser) {
  migrateAssetManagementSchema();
  const companyId = company(actor);
  const photo = getDb().prepare(`select photos.id,photos.batch_id as batchId,photos.stocktake_id as stocktakeId
    from asset_stocktake_photos photos join asset_stocktake_photo_batches batches on batches.id=photos.batch_id
    join asset_stocktakes stocktakes on stocktakes.id=photos.stocktake_id
    where photos.id=? and photos.company_id=? and photos.status in ('needs_review','unregistered','error')
    and batches.status in ('completed','failed') and stocktakes.status='in_progress'`)
    .get(photoId, companyId) as { id: string; batchId: string; stocktakeId: string } | undefined;
  if (!photo) throw new AssetManagementError("This photo cannot be retried.");
  const now = new Date().toISOString();
  getDb().transaction(() => {
    getDb().prepare(`update asset_stocktake_photos set status='uploaded',detected_serial=null,confidence=null,
      raw_text=null,asset_id=null,error=null,processed_at=null where id=?`).run(photoId);
    getDb().prepare(`update asset_stocktake_photo_batches set status='queued',error=null,completed_at=null,updated_at=? where id=?`).run(now, photo.batchId);
  })();
  kickBatch(photo.batchId);
  return { status: "queued" };
}

function kickStocktakePhotoProcessing(stocktakeId: string, companyId: string) {
  const batches = getDb().prepare(`select id from asset_stocktake_photo_batches
    where stocktake_id=? and company_id=? and status in ('queued','processing')`).all(stocktakeId, companyId) as Array<{ id: string }>;
  for (const batch of batches) kickBatch(batch.id);
}

function kickBatch(batchId: string) {
  if (runningBatches.has(batchId)) return;
  runningBatches.add(batchId);
  void processBatch(batchId).finally(() => runningBatches.delete(batchId));
}

async function processBatch(batchId: string) {
  const database = getDb();
  const batch = database.prepare(`select id,company_id as companyId,stocktake_id as stocktakeId,created_by as createdBy
    from asset_stocktake_photo_batches where id=? and status in ('queued','processing')`).get(batchId) as
    { id: string; companyId: string; stocktakeId: string; createdBy: string } | undefined;
  if (!batch) return;
  const actor: Processor = { companyId: batch.companyId, id: batch.createdBy };
  database.prepare(`update asset_stocktake_photo_batches set status='processing',error=null,updated_at=? where id=?`)
    .run(new Date().toISOString(), batchId);
  let worker: Worker | undefined;
  try {
    worker = await createWorker("eng", 1, {
      langPath: englishData.langPath,
      gzip: englishData.gzip,
      cacheMethod: "none",
    });
    const photos = database.prepare(`select id,batch_id as batchId,stocktake_id as stocktakeId,
      stored_name as storedName,status from asset_stocktake_photos
      where batch_id=? and status in ('uploaded','processing') order by datetime(created_at)`).all(batchId) as PhotoRow[];
    for (const photo of photos) {
      database.prepare(`update asset_stocktake_photos set status='processing',error=null where id=?`).run(photo.id);
      try {
        const ocr = await recognizePhoto(storedPath(photo.storedName), worker);
        const classification = classifyOcr(batch.companyId, batch.id, photo.id, ocr.text, ocr.confidence, ocr.barcodeSerials, ocr.suggestion);
        const details = extractDeviceDetails(batch.companyId, ocr.text);
        if (classification.asset && classification.exact) {
          const status = applyAssetMatch(photo, classification.asset, actor, ocr.confidence, ocr.text);
          syncPhotoObservation(photo.id, status === "unexpected" ? "unexpected" : status === "duplicate" ? "duplicate" : "registered", classification.asset.serial, classification.asset, details, true);
        } else {
          database.prepare(`update asset_stocktake_photos set status=?,detected_serial=?,confidence=?,raw_text=?,asset_id=?,error=?,processed_at=? where id=?`)
            .run(classification.status, classification.serial || null, ocr.confidence, ocr.text.slice(0, 4000),
              classification.asset?.id || null, classification.error || null, new Date().toISOString(), photo.id);
          syncPhotoObservation(photo.id, classification.status === "error" ? "unclear" : "needs_add", classification.serial, classification.asset, details);
        }
      } catch (error) {
        database.prepare(`update asset_stocktake_photos set status='error',error=?,processed_at=? where id=?`)
          .run(String(error instanceof Error ? error.message : error).slice(0, 500), new Date().toISOString(), photo.id);
        syncPhotoObservation(photo.id, "unclear", "");
      }
      database.prepare(`update asset_stocktake_photo_batches set updated_at=? where id=?`).run(new Date().toISOString(), batchId);
    }
    const now = new Date().toISOString();
    database.prepare(`update asset_stocktake_photo_batches set status='completed',completed_at=?,updated_at=?,error=null where id=?`)
      .run(now, now, batchId);
    audit(actor, "stocktake_photo_batch_completed", batchId, { stocktakeId: batch.stocktakeId, photos: photos.length });
  } catch (error) {
    database.prepare(`update asset_stocktake_photo_batches set status='failed',error=?,updated_at=? where id=?`)
      .run(String(error instanceof Error ? error.message : error).slice(0, 500), new Date().toISOString(), batchId);
  } finally {
    await worker?.terminate().catch(() => undefined);
  }
}

function syncPhotoObservation(photoId: string, classification: "registered" | "needs_add" | "unexpected" | "unclear" | "duplicate", serial: string, asset?: AssetMatch, details?: DeviceDetails, reviewed = false) {
  const now = new Date().toISOString();
  getDb().prepare(`update asset_stocktake_observations set asset_id=?,device_type=coalesce(nullif(?,''),device_type),
    brand=coalesce(nullif(?,''),brand),model=coalesce(nullif(?,''),model),serial_number=?,classification=?,
    intended_action=coalesce(intended_action,?),reviewed_at=case when ? then ? else reviewed_at end,
    updated_at=?,version=version+1 where photo_id=?`).run(
      asset?.id || null,
      asset?.deviceType || details?.deviceType || "",
      asset?.brand || details?.brand || "",
      asset?.model || details?.model || "",
      serial || null,classification,classification === "registered" || classification === "unexpected" ? "keep" : classification === "needs_add" ? "add" : "investigate",
      reviewed ? 1 : 0,now,now,photoId,
    );
}

async function recognizePhoto(filePath: string, worker: Worker) {
  let best: { image: Buffer; result: Awaited<ReturnType<Worker["recognize"]>>; score: number; angle: number } | undefined;
  const rotationTexts: string[] = [];
  const barcodeValues: string[] = [];
  for (const angle of [0, 90, 180, 270]) {
    const image = await sharp(filePath, { limitInputPixels: 40_000_000 }).rotate(angle)
      .resize({ width: 2400, height: 3200, fit: "inside", withoutEnlargement: true })
      .greyscale().normalize().sharpen().png().toBuffer();
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, tessedit_char_whitelist: "", tessedit_char_blacklist: "" });
    const result = await worker.recognize(image, {}, { blocks: true });
    const text = result.data.text.toUpperCase();
    rotationTexts.push(result.data.text);
    barcodeValues.push(...await scanBarcodes(image));
    const candidates = extractCandidates(text);
    const score = candidates.explicit.length * 100
      + (/SERIAL|SERVICE\s+TAG|S\s*[\/(I|]\s*N/.test(text) ? 40 : 0)
      + (/LENOVO|DELL|HP|APPLE|MICROSOFT|SAMSUNG/.test(text) ? 20 : 0)
      + (/THINKPAD|LATITUDE|ELITEBOOK|MACBOOK|SURFACE/.test(text) ? 20 : 0)
      + (result.data.confidence || 0) / 10;
    if (!best || score > best.score) best = { image, result, score, angle };
  }
  if (!barcodeValues.some((value) => normalizeBarcodeSerial(value))) {
    for (const angle of [10, 80, 100, 170, 190, 260, 280, 350]) {
      const image = await sharp(filePath, { limitInputPixels: 40_000_000 }).rotate(angle, { background: "white" })
        .resize({ width: 2400, height: 3200, fit: "inside", withoutEnlargement: true })
        .greyscale().normalize().sharpen().png().toBuffer();
      barcodeValues.push(...await scanBarcodes(image));
    }
  }
  if (!best) throw new Error("The photo could not be read.");
  const { image, result: first } = best;
  const blocks = (first.data.blocks || []) as Array<{ text: string; bbox: { x0: number; y0: number; x1: number; y1: number }; confidence: number }>;
  const metadata = await sharp(image).metadata();
  const extraText: string[] = [];
  const extraConfidence: number[] = [];
  for (const block of blocks.filter((item) => /serial|senal|s\s*\/\s*n|sisn|service\s+tag|assembled|pf[a-z0-9]{5,}/i.test(item.text)).slice(0, 5)) {
    const padX = Math.max(180, Math.round((block.bbox.x1 - block.bbox.x0) * 0.8));
    const padY = Math.max(45, Math.round((block.bbox.y1 - block.bbox.y0) * 2));
    const left = Math.max(0, block.bbox.x0 - padX);
    const top = Math.max(0, block.bbox.y0 - padY);
    const right = Math.min(metadata.width || block.bbox.x1, block.bbox.x1 + padX);
    const bottom = Math.min(metadata.height || block.bbox.y1, block.bbox.y1 + padY);
    if (right <= left || bottom <= top) continue;
    const region = await sharp(image).extract({ left, top, width: right - left, height: bottom - top })
      .resize({ width: Math.min(5000, Math.max(1200, (right - left) * 3)) }).sharpen().png().toBuffer();
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
      tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789:/.- ",
    });
    const result = await worker.recognize(region);
    extraText.push(result.data.text);
    extraConfidence.push(result.data.confidence);
  }
  const text = [...rotationTexts, ...extraText].filter(Boolean).join("\n").trim();
  const barcodeSerials = [...new Set(barcodeValues.map(normalizeBarcodeSerial).filter(Boolean))];
  let suggestion = "";
  // Ask for confirmation when a second reading without letter O changes a monitor serial.
  if (/THINK\s*VISION/i.test(text) && /\bV(?:O[A-Z0-9]|[A-Z0-9]O)[A-Z0-9]{5}\b/i.test(text)
    && !lenovoBoxSerials(text, barcodeSerials).hasBarcode) {
    try {
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, tessedit_char_whitelist: "", tessedit_char_blacklist: "Oo" });
      const smooth = await sharp(filePath, { limitInputPixels: 40_000_000 }).rotate(best.angle)
        .resize({ width: 2400, height: 3200, fit: "inside", withoutEnlargement: true })
        .greyscale().normalize().png().toBuffer();
      const retry = await worker.recognize(smooth, { rotateAuto: true });
      const { values } = lenovoBoxSerials(retry.data.text, []);
      if (values.length === 1 && /^V\d\d/.test(values[0])) suggestion = values[0];
    } catch {
      // Keep the original OCR and barcodes if the optional reading fails.
    }
  }
  return {
    text,
    suggestion,
    confidence: Math.round(Math.max(first.data.confidence || 0, ...extraConfidence, 0)),
    barcodeSerials,
  };
}

async function scanBarcodes(image: Buffer) {
  const metadata = await sharp(image).metadata();
  const width = metadata.width || 0;
  const height = metadata.height || 0;
  if (!width || !height) return [];
  const regions = [{ left: 0, top: 0, width, height }];
  const bandHeight = Math.max(100, Math.ceil(height / 5));
  for (let top = 0; top < height; top += Math.max(80, Math.floor(bandHeight * 0.7))) {
    regions.push({ left: 0, top, width, height: Math.min(bandHeight, height - top) });
  }
  const hints = new Map<DecodeHintType, unknown>([
    [DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.CODE_93]],
    [DecodeHintType.TRY_HARDER, true],
  ]);
  const values: string[] = [];
  for (const region of regions) {
    if (region.height < 80) continue;
    const { data, info } = await sharp(image).extract(region).greyscale().raw().toBuffer({ resolveWithObject: true });
    try {
      const source = new RGBLuminanceSource(new Uint8ClampedArray(data), info.width, info.height);
      const result = new MultiFormatOneDReader(hints).decode(new BinaryBitmap(new HybridBinarizer(source)), hints);
      values.push(result.getText());
    } catch {
      // A label contains several barcodes, so most isolated bands will intentionally have no result.
    }
  }
  return values;
}

function normalizeBarcodeSerial(value: string) {
  let normalized = cleanSerial(value);
  if (/^(?:1P(?:40|4X|6\d)[A-Z0-9]{8}|GMC\d{9,})$/.test(normalized)) return "";
  const lenovoSerial = normalized.match(/PF[A-Z0-9]{6}/)?.[0];
  if (lenovoSerial) normalized = lenovoSerial;
  if (normalized.length < 5 || normalized.length > 24) return "";
  if ((normalized.match(/[A-Z]/g)?.length || 0) < 2 || (normalized.match(/[0-9]/g)?.length || 0) < 2) return "";
  if (/^(?:21[A-Z0-9]{8,}|30S|31P|1S21|UUID|UPC|EAN|MTM|MAC)/.test(normalized) || /^[0-9A-F]{12}$/.test(normalized)) return "";
  return normalized;
}

function extractCandidates(text: string) {
  const lines = text.toUpperCase().split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const explicit: string[] = [];
  for (const line of lines) {
    if (/UUID|M(?:APT|AC)|WLAN|UPC|EAN|MTM|PRODUCT\s+KEY|BATTERY|COMPLIANCE/.test(line)) continue;
    const marker = line.match(/(?:SERIAL(?:\s+(?:NUMBER|NO))?|SENAL|(?:\(?S\)?\s*)?S\s*[\/(I|]?\s*N|SISN|SERVICE\s+TAG)\s*[:#.\-]?\s*(.*)$/);
    if (!marker) continue;
    const tokens = marker[1].match(/[A-Z0-9-]{5,40}/g) || [];
    for (const token of tokens) explicit.push(cleanSerial(token));
  }
  const general = lines.flatMap((line) => line.match(/[A-Z0-9-]{6,40}/g) || []).map(cleanSerial)
    .filter((value) => (value.match(/[A-Z]/g)?.length || 0) >= 2 && (value.match(/[0-9]/g)?.length || 0) >= 2);
  const unique = (values: string[]) => [...new Set(values.filter((value) => value.length >= 5 && value.length <= 24))];
  return { explicit: unique(explicit), all: unique([...explicit, ...general]) };
}

function classifyOcr(companyId: string, batchId: string, photoId: string, text: string, confidence: number, barcodeSerials: string[] = [], suggestion = "") {
  const candidates = extractCandidates(text);
  const { values: boxSerials, hasBarcode } = lenovoBoxSerials(text, barcodeSerials);
  if (suggestion && !hasBarcode && !boxSerials.includes(suggestion)) {
    return { status: "needs_review" as PhotoStatus, serial: suggestion, exact: false,
      error: "Check the suggested serial against the label. OCR may have confused letters and digits." };
  }
  if (boxSerials.length > 1) {
    return { status: "needs_review" as PhotoStatus, serial: "", exact: false,
      error: "Conflicting serial numbers detected. Check the S/N on the label." };
  }
  if (!hasBarcode && /^V(?:O.|.O)/.test(boxSerials[0] || "") && /THINK\s*VISION/i.test(text)) {
    return { status: "needs_review" as PhotoStatus, serial: boxSerials[0], exact: false,
      error: "Check the letter O and digit 0 against the S/N on the label." };
  }
  const trusted = boxSerials.length ? boxSerials : [...new Set([...barcodeSerials, ...candidates.explicit])];
  const assets = getDb().prepare(`select id,upper(serial_number) as serial,name as assetTag,
    coalesce(location,'') as location,status,type as deviceType,coalesce(brand,'') as brand,coalesce(model,'') as model
    from assets where company_id=? and coalesce(serial_number,'')!=''`)
    .all(companyId) as AssetMatch[];
  for (const candidate of boxSerials.length ? boxSerials : candidates.all) {
    const asset = assets.find((item) => cleanSerial(item.serial) === candidate);
    if (asset && boxSerials.length && !hasBarcode && /[1IL]$/.test(candidate)) {
      const prefix = candidate.slice(0, -1);
      const ambiguous = assets.some((item) => item.id !== asset.id &&
        ["1", "I", "L"].some((end) => cleanSerial(item.serial) === prefix + end));
      if (ambiguous) return { status: "needs_review" as PhotoStatus, serial: candidate, exact: false,
        error: "Similar registered serials. Confirm the last character on the label." };
    }
    if (asset && boxSerials.length && !candidates.all.includes(candidate)) {
      return { status: "needs_review" as PhotoStatus, serial: asset.serial, asset, exact: false,
        error: "Confirm the extracted serial against the S/N on the label." };
    }
    if (asset) return { status: "matched" as PhotoStatus, serial: asset.serial, asset, exact: true, error: "" };
  }

  const scored = assets.flatMap((asset) => trusted.map((candidate) => ({
    asset,
    candidate,
    distance: levenshtein(cleanSerial(asset.serial), candidate),
  }))).filter((item) => Math.abs(cleanSerial(item.asset.serial).length - item.candidate.length) <= 2)
    .sort((a, b) => a.distance - b.distance);
  const best = scored[0];
  const nextAsset = scored.find((item) => item.asset.id !== best?.asset.id);
  const threshold = best && cleanSerial(best.asset.serial).length >= 8 ? 2 : 1;
  if (best && best.distance <= threshold && (!nextAsset || nextAsset.distance >= best.distance + 2)) {
    if (boxSerials.length) {
      return { status: "needs_review" as PhotoStatus, serial: best.candidate, exact: false,
        error: "Similar registered serial " + best.asset.serial + ". Check the S/N on the label." };
    }
    return {
      status: "needs_review" as PhotoStatus,
      serial: best.asset.serial,
      asset: best.asset,
      exact: false,
      error: `OCR read ${best.candidate}. Confirm the suggested registered serial.`,
    };
  }
  const serial = trusted[0] || "";
  if (serial && (hasBarcode || barcodeSerials.includes(serial) || confidence >= 35)) return { status: "unregistered" as PhotoStatus, serial, exact: false, error: "" };
  return {
    status: "error" as PhotoStatus,
    serial,
    exact: false,
    error: serial ? "The detected serial is unclear. Confirm or correct it." : "No serial number could be read from this photo.",
  };
}

function findAssetBySerial(companyId: string, serial: string) {
  const assets = getDb().prepare(`select id,upper(serial_number) as serial,name as assetTag,coalesce(location,'') as location,status,
    type as deviceType,coalesce(brand,'') as brand,coalesce(model,'') as model
    from assets where company_id=? and coalesce(serial_number,'')!=''`).all(companyId) as AssetMatch[];
  return assets.find((asset) => cleanSerial(asset.serial) === cleanSerial(serial));
}

function extractDeviceDetails(companyId: string, text: string): DeviceDetails {
  const normalized = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const findReference = (type: "brand" | "model") => {
    const values = getDb().prepare(`select name from company_reference_items where company_id=? and type=? order by length(name) desc`)
      .pluck().all(companyId, type) as string[];
    return values.find((value) => normalized.includes(value.toUpperCase().replace(/[^A-Z0-9]/g, ""))) || "";
  };
  const brand = findReference("brand") || (["LENOVO", "DELL", "HP", "APPLE", "MICROSOFT", "SAMSUNG"].find((value) => normalized.includes(value)) || "").replace("LENOVO", "Lenovo");
  let model = findReference("model");
  if (!model && /(?:T|H)INKPADP16GEN2/.test(normalized)) model = "ThinkPad P16 Gen 2";
  const deviceType = /THINKPAD|NOTEBOOK|LAPTOP|MACBOOK|ELITEBOOK|LATITUDE/.test(normalized) ? "Laptop"
    : /MONITOR|DISPLAY/.test(normalized) ? "Monitor"
    : /DESKTOP|WORKSTATION/.test(normalized) ? "Desktop"
    : /TABLET|IPAD/.test(normalized) ? "Tablet"
    : /PHONE|IPHONE|GALAXY/.test(normalized) ? "Mobile phone" : "";
  return { deviceType, brand, model };
}

function applyAssetMatch(photo: { id: string; batchId: string; stocktakeId: string }, asset: AssetMatch, actor: Processor, confidence: number, rawText?: string) {
  const database = getDb();
  const detectedText = rawText?.slice(0, 4000) ?? null;
  const duplicate = database.prepare(`select id from asset_stocktake_photos where stocktake_id=? and id!=? and asset_id=?
    and status in ('matched','unexpected','duplicate') limit 1`).get(photo.stocktakeId, photo.id, asset.id);
  const now = new Date().toISOString();
  if (duplicate) {
    database.prepare(`update asset_stocktake_photos set status='duplicate',detected_serial=?,confidence=?,raw_text=coalesce(?,raw_text),
      asset_id=?,error='This serial was already found in another photo in this batch.',processed_at=? where id=?`)
      .run(asset.serial, confidence, detectedText, asset.id, now, photo.id);
    return "duplicate" as PhotoStatus;
  }
  const expected = database.prepare(`select 1 from asset_stocktakes stocktakes
    where stocktakes.id=? and (lower(?)=lower(stocktakes.location) or exists(
      select 1 from asset_stocktake_items items where items.stocktake_id=stocktakes.id and items.asset_id=?
      and lower(coalesce(items.expected_location,''))=lower(stocktakes.location)
    ))`).get(photo.stocktakeId, asset.location, asset.id);
  recordStocktakeCode({ id: photo.stocktakeId, code: asset.serial }, actor);
  const status: PhotoStatus = expected ? "matched" : "unexpected";
  database.prepare(`update asset_stocktake_photos set status=?,detected_serial=?,confidence=?,raw_text=coalesce(?,raw_text),asset_id=?,error=null,processed_at=? where id=?`)
    .run(status, asset.serial, confidence, detectedText, asset.id, now, photo.id);
  return status;
}

function levenshtein(left: string, right: string) {
  const row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i++) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= right.length; j++) {
      const current = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (left[i - 1] === right[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[right.length];
}

async function cleanupExpiredPhotos(companyId: string) {
  const cutoff = new Date(Date.now() - PHOTO_RETENTION_DAYS * 86400000).toISOString();
  const rows = getDb().prepare(`select distinct batches.id,photos.stored_name as storedName from asset_stocktake_photo_batches batches
    left join asset_stocktake_photos photos on photos.batch_id=batches.id
    where batches.company_id=? and batches.status in ('completed','failed') and batches.updated_at<?`).all(companyId, cutoff) as
    Array<{ id: string; storedName: string | null }>;
  if (!rows.length) return;
  for (const row of rows) if (row.storedName) await unlink(storedPath(row.storedName)).catch(() => undefined);
  const batchIds = [...new Set(rows.map((row) => row.id))];
  const remove = getDb().prepare(`delete from asset_stocktake_photo_batches where id=? and company_id=?`);
  getDb().transaction(() => { for (const id of batchIds) remove.run(id, companyId); })();
  for (const id of batchIds) await rm(path.join(photoRoot(), companyId, id), { recursive: true, force: true }).catch(() => undefined);
}
