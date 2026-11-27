import { NextResponse } from "next/server";
import { getPublicHandover, respondToHandover } from "@/lib/operations/asset-operations";
import { getPublicHandoverRequest, respondToHandoverRequest } from "@/lib/operations/handovers";
import { allowPublicRequest } from "@/lib/auth/auth-store";
import { errorResponse } from "@/lib/http/http-errors";
import { readJsonObject } from "@/lib/http/request-body";

// Unauthenticated, token-based. Grouped handovers first; legacy per-device links keep working until they expire.
// Referrer protection for the token comes from the /handover page meta tag (proxy.ts sets the global header).
const headers = { "Cache-Control": "no-store" };
const tooMany = () => NextResponse.json({ error: "Too many attempts. Try again later." }, { status: 429, headers });
const invalidToken = () => NextResponse.json({ error: "A valid handover token is required." }, { status: 400, headers });

export async function GET(request: Request) {
  try {
    if (!allowPublicRequest("handover", request)) return tooMany();
    const token = new URL(request.url).searchParams.get("token") || "";
    if (!token || token.length > 200) return invalidToken();
    const grouped = getPublicHandoverRequest(token);
    if (grouped) return NextResponse.json(grouped, { headers });
    const legacy = getPublicHandover(token);
    return NextResponse.json({
      employeeName: legacy.employeeName, delivery: "", location: "", notes: legacy.notes, issuedAt: legacy.assignedAt, issuedBy: "",
      devices: [{ assetTag: legacy.assetTag, assetType: legacy.assetType, brand: "", model: "", temporaryUntil: "" }],
    }, { headers });
  } catch (error) {
    return errorResponse(request, error, "Unable to load the handover.");
  }
}

export async function POST(request: Request) {
  try {
    if (!allowPublicRequest("handover", request)) return tooMany();
    const parsed = await readJsonObject(request, 64 * 1024);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return NextResponse.json({ error: "Invalid request." }, { status: 400, headers });
    const body = parsed as Record<string, unknown>;
    const token = typeof body.token === "string" ? body.token : "";
    if (!token || token.length > 200) return invalidToken();
    const result = await respondToHandoverRequest(token, body) ?? respondToHandover(token, body);
    return NextResponse.json({ result }, { headers });
  } catch (error) {
    return errorResponse(request, error, "Unable to record the handover response.");
  }
}
