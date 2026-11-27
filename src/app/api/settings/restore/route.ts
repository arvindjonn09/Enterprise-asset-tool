import { NextResponse } from "next/server";
import { MAX_DATABASE_BACKUP_BYTES, stageDatabaseRestore } from "@/lib/database/database-restore";
import { errorResponse } from "@/lib/http/http-errors";
import { requirePermission } from "@/lib/auth/permissions";

export const runtime = "nodejs";

export async function POST(request: Request) {
  try {
    const permission = requirePermission(request, "manage_company_users");
    if (!permission.ok) return NextResponse.json({ error: permission.error }, { status: permission.status });
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data")) {
      return NextResponse.json({ error: "Upload a SQLite backup using multipart form data." }, { status: 415 });
    }
    const declared = Number(request.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > MAX_DATABASE_BACKUP_BYTES + 1024 * 1024) {
      return NextResponse.json({ error: "The backup must be 100 MB or smaller." }, { status: 413 });
    }
    const value = (await request.formData()).get("backup");
    if (!(value instanceof File)) return NextResponse.json({ error: "Choose a SQLite backup file." }, { status: 400 });
    const result = await stageDatabaseRestore(value, permission.user);
    setTimeout(() => process.exit(0), 1500).unref();
    return NextResponse.json({ message: "Backup validated. The application is restarting to restore it.", ...result });
  } catch (error) {
    return errorResponse(request, error, "Unable to restore the database backup.");
  }
}
