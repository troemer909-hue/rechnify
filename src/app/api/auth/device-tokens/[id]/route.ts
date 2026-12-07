import { NextResponse } from "next/server";
import { TenantRole } from "@prisma/client";
import { db } from "@/lib/db";
import { requireRole, UnauthorizedError } from "@/lib/rbac";

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  let context;
  try { context = await requireRole(TenantRole.ADMIN); }
  catch (error) {
    if (error instanceof UnauthorizedError) return NextResponse.json({ error: error.message }, { status: 403 });
    throw error;
  }
  const { id } = await params;
  const result = await db.deviceToken.updateMany({
    where: { id, tenantId: context.tenantId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (result.count !== 1) return NextResponse.json({ error: "Token nicht gefunden oder bereits widerrufen." }, { status: 404 });
  return NextResponse.json({ revoked: true });
}
