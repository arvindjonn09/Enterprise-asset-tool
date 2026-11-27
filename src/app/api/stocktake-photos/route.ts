import { readFile } from "node:fs/promises";
import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/http/http-errors";
import { requirePermission } from "@/lib/auth/permissions";
import { readJsonObject } from "@/lib/http/request-body";
import {
  correctStocktakePhoto,
  deleteStocktakePhoto,
  getStocktakePhoto,
  listStocktakePhotoBatches,
  queueStocktakePhotoBatch,
  retryStocktakePhoto,
  saveStocktakePhotoAsset,
  uploadStocktakePhoto,
  validateStocktakePhoto,
} from "@/lib/operations/stocktake-photos";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const permission = requirePermission(request, "view_asset_management");
    if (!permission.ok) return NextResponse.json({ error: permission.error }, { status: permission.status });
    const params = new URL(request.url).searchParams;
    const photoId = params.get("photoId")?.trim();
    if (photoId) {
      const photo = getStocktakePhoto(photoId, permission.user);
      const bytes = await readFile(photo.filePath);
      return new NextResponse(bytes, {
        headers: {
          "Cache-Control": "private, no-store",
          "Content-Length": String(bytes.length),
          "Content-Type": photo.mimeType,
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    const stocktakeId = params.get("stocktakeId")?.trim() || "";
    if (!stocktakeId) return NextResponse.json({ error: "Choose a stocktake." }, { status: 400 });
    return NextResponse.json({ batches: listStocktakePhotoBatches(stocktakeId, permission.user) }, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return errorResponse(request, error, "Unable to load stocktake photos.");
  }
}

export async function POST(request: Request) {
  try {
    if (request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) {
      const permission = requirePermission(request, "manage_asset_allocations");
      if (!permission.ok) return NextResponse.json({ error: permission.error }, { status: permission.status });
      const form = await request.formData();
      const file = form.get("photo");
      if (!(file instanceof File)) return NextResponse.json({ error: "Choose a photo to upload." }, { status: 400 });
      if (form.get("action") === "validate") return NextResponse.json(await validateStocktakePhoto(file, permission.user));
      const result = await uploadStocktakePhoto({
        stocktakeId: String(form.get("stocktakeId") || ""),
        batchId: String(form.get("batchId") || "") || undefined,
        clientId: String(form.get("clientId") || ""),
        code: String(form.get("code") || ""),
        capturedAt: String(form.get("capturedAt") || ""),
        deviceType: String(form.get("deviceType") || ""),
        brand: String(form.get("brand") || ""),
        model: String(form.get("model") || ""),
        quantity: Number(form.get("quantity") || 1),
        file,
      }, permission.user);
      return NextResponse.json(result, { status: 201 });
    }
    const body = await readJsonObject(request, 32 * 1024);
    const action = String(body.action || "");
    const permission = requirePermission(request, "manage_asset_allocations");
    if (!permission.ok) return NextResponse.json({ error: permission.error }, { status: permission.status });
    if (action === "queue") return NextResponse.json(queueStocktakePhotoBatch(String(body.batchId || ""), permission.user));
    if (action === "correct") return NextResponse.json(correctStocktakePhoto(String(body.photoId || ""), String(body.serial || ""), permission.user));
    if (action === "retry") return NextResponse.json(retryStocktakePhoto(String(body.photoId || ""), permission.user));
    if (action === "save") {
      const recordsPermission = requirePermission(request, "manage_asset_records");
      if (!recordsPermission.ok) return NextResponse.json({ error: recordsPermission.error }, { status: recordsPermission.status });
      return NextResponse.json(saveStocktakePhotoAsset(String(body.photoId || ""), body, recordsPermission.user));
    }
    return NextResponse.json({ error: "Unsupported photo action." }, { status: 400 });
  } catch (error) {
    return errorResponse(request, error, "Unable to update stocktake photos.");
  }
}

export async function DELETE(request: Request) {
  try {
    const permission = requirePermission(request, "manage_asset_allocations");
    if (!permission.ok) return NextResponse.json({ error: permission.error }, { status: permission.status });
    const photoId = new URL(request.url).searchParams.get("photoId")?.trim() || "";
    await deleteStocktakePhoto(photoId, permission.user);
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    return errorResponse(request, error, "Unable to remove the stocktake photo.");
  }
}
