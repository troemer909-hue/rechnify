import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { bizzify } from "@/lib/bizzify";
import { db } from "@/lib/db";

export const runtime = "nodejs";

type JsonObject = Record<string, unknown>;
function object(value: unknown): JsonObject { return value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : {}; }
function string(value: unknown): string | null { return typeof value === "string" && value ? value : null; }
function signatureIsValid(rawBody: string, signature: string | null) {
  const secret = process.env.BIZZIFY_INBOUND_SECRET;
  if (!secret || !signature) return false;
  const supplied = signature.replace(/^sha256=/, "");
  if (!/^[0-9a-f]{64}$/i.test(supplied)) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(supplied, "hex");
  const b = Buffer.from(expected, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

const products = {
  EINZELKAUF: { quantity: 1, source: "EINZELKAUF" },
  PACK_20: { quantity: 20, source: "PACK_20" },
  PACK_50: { quantity: 50, source: "PACK_50" },
} as const;

export async function POST(request: Request) {
  const rawBody = await request.text();
  if (!signatureIsValid(rawBody, request.headers.get("x-bizzify-signature"))) return NextResponse.json({ error: "Ungültige Signatur." }, { status: 400 });
  let parsed: unknown;
  try { parsed = JSON.parse(rawBody); }
  catch { return NextResponse.json({ error: "Ungültiges JSON." }, { status: 400 }); }
  const event = object(parsed);
  const data = object(event.data);
  const metadata = object(data.metadata ?? event.metadata);
  const type = string(event.type);
  if (!type) return NextResponse.json({ error: "Ereignistyp fehlt." }, { status: 400 });

  if (type === "purchase.completed") {
    const tenantId = string(metadata.tenantId);
    const invoiceId = string(metadata.invoiceId);
    const product = string(metadata.product) as keyof typeof products | null;
    const sessionId = string(metadata.sessionId) ?? string(data.sessionId) ?? string(data.id) ?? string(event.sessionId) ?? string(event.id);
    if (!tenantId || !sessionId || !product || !(product in products)) return NextResponse.json({ error: "Kaufmetadaten sind unvollständig." }, { status: 400 });
    const info = products[product];
    try {
      await db.$transaction(async (tx) => {
        await tx.payment.create({ data: { tenantId, invoiceId, bizzifySessionId: sessionId, product } });
        await tx.invoiceCredit.create({ data: { tenantId, quantity: info.quantity, remaining: info.quantity, source: info.source } });
        if (product === "EINZELKAUF" && invoiceId) {
          await tx.invoice.updateMany({ where: { id: invoiceId, tenantId, deletedAt: null }, data: { paidAt: new Date() } });
        }
      });
    } catch (error) {
      if (object(error).code === "P2002") return NextResponse.json({ received: true, duplicate: true });
      console.error("Could not record Bizzify purchase", error);
      return NextResponse.json({ error: "Kauf konnte nicht verbucht werden." }, { status: 500 });
    }
    return NextResponse.json({ received: true });
  }

  if (type === "entitlement.updated" || type === "subscription.renewed") {
    const tenantIdFromMeta = string(metadata.tenantId);
    const accountUuid = string(data.accountUuid) ?? string(metadata.accountUuid) ?? (tenantIdFromMeta ? (await db.tenant.findUnique({ where: { id: tenantIdFromMeta }, select: { bizzifyAccountUuid: true } }))?.bizzifyAccountUuid ?? null : null);
    if (!accountUuid) return NextResponse.json({ error: "Bizzify Account wurde nicht gefunden." }, { status: 400 });
    const tenant = await db.tenant.findUnique({ where: { bizzifyAccountUuid: accountUuid }, select: { id: true } });
    if (!tenant) return NextResponse.json({ error: "Mandant wurde nicht gefunden." }, { status: 404 });
    try {
      const entitlement = await bizzify.getEntitlement(accountUuid);
      const status = entitlement?.status ?? string(data.status) ?? "canceled";
      const planKey = entitlement?.planKey ?? string(data.planKey) ?? "rechnify-monatspauschale";
      const currentPeriodEndValue = entitlement?.currentPeriodEnd ?? string(data.currentPeriodEnd);
      const currentPeriodEnd = currentPeriodEndValue ? new Date(currentPeriodEndValue) : null;
      await db.subscription.upsert({
        where: { tenantId: tenant.id },
        create: { tenantId: tenant.id, bizzifyAccountUuid: accountUuid, planKey, status, currentPeriodEnd },
        update: { bizzifyAccountUuid: accountUuid, planKey, status, currentPeriodEnd },
      });
    } catch (error) {
      console.error("Could not sync Bizzify entitlement", error);
      return NextResponse.json({ error: "Abo-Status konnte nicht synchronisiert werden." }, { status: 502 });
    }
    return NextResponse.json({ received: true });
  }

  return NextResponse.json({ received: true, ignored: true });
}
