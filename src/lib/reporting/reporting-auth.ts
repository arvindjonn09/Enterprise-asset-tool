import "server-only";

import crypto from "node:crypto";
import { getDb } from "@/lib/database/assets-db";
import { getCompanyBySlug } from "@/lib/auth/auth-store";
import { requirePermission, type Permission } from "@/lib/auth/permissions";

export function reportingTokens() {
  const db = getDb();
  db.exec("create table if not exists reporting_tokens (company_id text primary key, token_hash text not null unique)");
  return db;
}

export function hasReportingToken(companyId: string) {
  return Boolean(reportingTokens().prepare("select 1 from reporting_tokens where company_id=?").get(companyId));
}

export function requireReportingAccess(request: Request, permission: Permission = "view_asset_financials") {
  const configured = process.env.POWER_BI_REPORTING_TOKEN;
  const supplied = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (supplied) {
    const hash = crypto.createHash("sha256").update(supplied).digest("hex");
    const company = reportingTokens().prepare("select c.id,c.status from reporting_tokens t join companies c on c.id=t.company_id where t.token_hash=?")
      .get(hash) as { id: string; status: string } | undefined;
    if (company?.status === "active") return { ok: true as const, companyId: company.id, access: "power-bi" as const };
  }
  if (configured && supplied && configured.length >= 32) {
    const expected = Buffer.from(configured);
    const actual = Buffer.from(supplied);
    if (expected.length === actual.length && crypto.timingSafeEqual(expected, actual)) {
      const company = getCompanyBySlug(process.env.POWER_BI_COMPANY_SLUG || "");
      if (company?.status === "active" && !hasReportingToken(company.id)) return { ok: true as const, companyId: company.id, access: "power-bi" as const };
      return { ok: false as const, status: 403, error: "Reporting company is unavailable." };
    }
  }
  const session = requirePermission(request, permission);
  if (!session.ok) return session;
  return { ok: true as const, companyId: session.user.companyId!, access: "session" as const, user: session.user };
}
