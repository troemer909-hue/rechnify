import { NextResponse } from "next/server";
import { TenantRole } from "@prisma/client";
import { z } from "zod";
import { bizzify, ensureBizzifyAccount } from "@/lib/bizzify";
import { getMonthlyUsage } from "@/lib/billing";
import { db } from "@/lib/db";
import { requireRole, UnauthorizedError } from "@/lib/rbac";

const bodySchema = z.object({ invoiceId: z.string().min(1), product: z.enum(["EINZELKAUF", "PACK_20", "PACK_50"]) });
const productInfo = { EINZELKAUF: { articleKey: "RN-INVOICE-SINGLE", credits: 1 }, PACK_20: { articleKey: "RN-PACK-20", credits: 20 }, PACK_50: { articleKey: "RN-PACK-50", credits: 50 } } as const;

export async function POST(request: Request) {
  let context;
  try { context = await requireRole(TenantRole.REVIEWER); }
  catch (error) { if (error instanceof UnauthorizedError) return NextResponse.json({ error: error.message }, { status: 403 }); throw error; }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Ungültige Zahlungsanfrage." }, { status: 400 });
  const invoice = await db.invoice.findFirst({ where: { id: parsed.data.invoiceId, tenantId: context.tenantId, status: { in: ["REVIEW", "FAILED"] }, deletedAt: null }, select: { id: true } });
  if (!invoice) return NextResponse.json({ error: "Rechnung nicht gefunden." }, { status: 404 });
  try {
    const usage = await getMonthlyUsage(context.tenantId, invoice.id);
    if (usage.hasSubscription || usage.hasPaidThisInvoice || usage.creditsRemaining > 0 || usage.count < 3) return NextResponse.json({ error: "Für dieses Kontingent ist derzeit kein Kauf erforderlich." }, { status: 409 });
    const accountUuid = await ensureBizzifyAccount(context.tenantId);
    const { articleKey } = productInfo[parsed.data.product];
    const origin = process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin;
    const reviewUrl = `${origin}/app/invoices/${encodeURIComponent(invoice.id)}/review?payment=success`;
    const { url } = await bizzify.createPaymentSession(accountUuid, articleKey, 1, { invoiceId: invoice.id, tenantId: context.tenantId, product: parsed.data.product }, { successUrl: reviewUrl, cancelUrl: reviewUrl.replace("payment=success", "payment=cancelled") });
    return NextResponse.json({ url });
  } catch (error) {
    console.error("Bizzify checkout-session failed", error);
    return NextResponse.json({ error: "Der Bezahlvorgang konnte nicht gestartet werden." }, { status: 502 });
  }
}
