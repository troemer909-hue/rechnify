import { NextResponse } from "next/server";
import { makeUsageForTenant } from "@/lib/billing";
import { getSession } from "@/lib/session";

export async function GET(request: Request) {
  const session = await getSession();
  if (!session?.activeTenantId) return NextResponse.json({ error: "Nicht angemeldet." }, { status: 401 });
  const invoiceId = new URL(request.url).searchParams.get("invoiceId") ?? undefined;
  const result = await makeUsageForTenant(session.activeTenantId, invoiceId);
  if (!result.usage) return NextResponse.json({ error: result.error }, { status: 503 });
  return NextResponse.json({ ...result.usage, limit: Number.isFinite(result.usage.limit) ? result.usage.limit : null });
}
