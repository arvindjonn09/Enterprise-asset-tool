import { NextResponse } from "next/server";
import {
  assetLifecycleIsConsistent,
  assetSchemaIsCurrent,
} from "@/lib/assets/asset-management";
import { getDb } from "@/lib/database/assets-db";

export function GET() {
  try {
    getDb().prepare("select 1").get();
    if (!assetSchemaIsCurrent()) throw new Error("Database migration required.");
    if (!assetLifecycleIsConsistent())
      throw new Error("Asset lifecycle data is inconsistent.");
    return NextResponse.json({ status: "ready" });
  } catch {
    return NextResponse.json({ status: "unavailable" }, { status: 503 });
  }
}
