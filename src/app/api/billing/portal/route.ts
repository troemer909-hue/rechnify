import { NextResponse } from "next/server";
import { TenantRole } from "@prisma/client";
import { bizzify, ensureBizzifyAccount } from "@/lib/bizzify";
import { requireRole, UnauthorizedError } from "@/lib/rbac";

export async function POST() {
  let context;
  try { context = await requireRole(TenantRole.ADMIN); }
  catch (error) { if (error instanceof UnauthorizedError) return NextResponse.json({ error: error.message }, { status: 403 }); throw error; }
  try {
    const accountUuid = await ensureBizzifyAccount(context.tenantId);
    const origin = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
    const { url } = await bizzify.createPortalSession(accountUuid, `${origin}/app/invoices`);
    return NextResponse.json({ url });
  } catch (error) {
    console.error("Bizzify portal session failed", error);
    return NextResponse.json({ error: "Das Kundenportal konnte nicht geöffnet werden." }, { status: 502 });
  }
}
