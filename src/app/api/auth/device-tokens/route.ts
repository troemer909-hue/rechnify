import { NextResponse } from "next/server";
import { TenantRole } from "@prisma/client";
import { z } from "zod";
import { createDeviceToken, storeDeviceToken } from "@/lib/device-tokens";
import { db } from "@/lib/db";
import { requireRole, UnauthorizedError } from "@/lib/rbac";

const createSchema = z.object({ label: z.string().trim().min(1, "Gib dem Token einen Namen.").max(120, "Der Name darf höchstens 120 Zeichen lang sein.") });

async function getAdminContext() {
  return requireRole(TenantRole.ADMIN);
}

export async function GET() {
  let context;
  try { context = await getAdminContext(); }
  catch (error) {
    if (error instanceof UnauthorizedError) return NextResponse.json({ error: error.message }, { status: 403 });
    throw error;
  }
  const tokens = await db.deviceToken.findMany({
    where: { tenantId: context.tenantId, revokedAt: null },
    orderBy: { createdAt: "desc" },
    select: { id: true, label: true, lastUsedAt: true, createdAt: true },
  });
  return NextResponse.json({ tokens });
}

export async function POST(request: Request) {
  let context;
  try { context = await getAdminContext(); }
  catch (error) {
    if (error instanceof UnauthorizedError) return NextResponse.json({ error: error.message }, { status: 403 });
    throw error;
  }
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Ungültiges Token-Label." }, { status: 400 });
  const token = createDeviceToken();
  const tokenHash = await storeDeviceToken(token);
  const record = await db.deviceToken.create({
    data: { tenantId: context.tenantId, createdById: context.session.userId, label: parsed.data.label, tokenHash },
    select: { id: true, label: true, createdAt: true },
  });
  return NextResponse.json({ token, deviceToken: record }, { status: 201 });
}
