import { NextResponse } from "next/server";
import { TenantRole } from "@prisma/client";
import { bizzify, ensureBizzifyAccount } from "@/lib/bizzify";
import { requireRole, UnauthorizedError } from "@/lib/rbac";

export async function POST(request: Request) {
  let context;
  try { context = await requireRole(TenantRole.ADMIN); }
  catch (error) { if (error instanceof UnauthorizedError) return NextResponse.json({ error: error.message }, { status: 403 }); throw error; }
  try {
    const accountUuid = await ensureBizzifyAccount(context.tenantId);
    const origin = process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin;
    const { url } = await bizzify.createSubscriptionSession(accountUuid, "rechnify-monatspauschale", { tenantId: context.tenantId }, { successUrl: `${origin}/app/invoices?subscription=success`, cancelUrl: `${origin}/app/invoices` });
    return NextResponse.json({ url });
  } catch (error) {
    console.error("Bizzify subscription checkout failed", error);
    return NextResponse.json({ error: "Das Monatsabo konnte nicht gestartet werden." }, { status: 502 });
  }
}
