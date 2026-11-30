import type { InvoiceCredit, Prisma } from "@prisma/client";
import { bizzify, ensureBizzifyAccount } from "@/lib/bizzify";
import { db } from "@/lib/db";

export class LimitReachedError extends Error {
  constructor(public readonly limit: number, public readonly count: number) {
    super(limit === 100 ? "Monatskontingent ausgeschöpft (100/100). Weitere Rechnungen sind ab dem 1. des nächsten Monats verfügbar." : "Ihr kostenloses Kontingent für diesen Monat ist aufgebraucht (3/3). Wählen Sie eine Zahlungsoption, um fortzufahren.");
    this.name = "LimitReachedError";
  }
}

export type MonthlyUsage = {
  count: number;
  limit: number;
  hasSubscription: boolean;
  creditsRemaining: number;
  hasPaidThisInvoice: boolean;
};

export async function getMonthlyUsage(tenantId: string, invoiceId?: string): Promise<MonthlyUsage> {
  const accountUuid = await ensureBizzifyAccount(tenantId);
  const [count, credits, invoice, entitlement, subscription] = await Promise.all([
    db.invoice.count({ where: { tenantId, status: { in: ["DONE", "GENERATING", "CONFIRMED"] }, createdAt: { gte: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)) } } }),
    db.invoiceCredit.aggregate({ where: { tenantId, remaining: { gt: 0 } }, _sum: { remaining: true } }),
    invoiceId ? db.invoice.findFirst({ where: { id: invoiceId, tenantId, deletedAt: null }, select: { paidAt: true } }) : Promise.resolve(null),
    bizzify.getEntitlement(accountUuid),
    db.subscription.findUnique({ where: { tenantId }, select: { planKey: true, status: true, currentPeriodEnd: true } }),
  ]);
  const now = new Date();
  const localSubscriptionActive = subscription?.planKey === "rechnify-monatspauschale" && (subscription.status === "active" || (subscription.status === "canceled" && !!subscription.currentPeriodEnd && subscription.currentPeriodEnd > now));
  const remoteSubscriptionActive = !!entitlement && entitlement.planKey === "rechnify-monatspauschale" && (entitlement.status !== "canceled" || (!!entitlement.currentPeriodEnd && new Date(entitlement.currentPeriodEnd) > now));
  const hasSubscription = localSubscriptionActive || remoteSubscriptionActive;
  const creditsRemaining = credits._sum.remaining ?? 0;
  return { count, limit: hasSubscription ? 100 : creditsRemaining > 0 ? Infinity : 3, hasSubscription, creditsRemaining, hasPaidThisInvoice: !!invoice?.paidAt };
}

export async function consumeInvoiceAllowance(tx: Prisma.TransactionClient, tenantId: string, invoiceId: string, hasSubscription: boolean) {
  const invoice = await tx.invoice.findFirst({ where: { id: invoiceId, tenantId, deletedAt: null }, select: { paidAt: true } });
  if (!invoice) throw new Error("Rechnung nicht gefunden.");
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const count = await tx.invoice.count({ where: { tenantId, status: { in: ["DONE", "GENERATING", "CONFIRMED"] }, createdAt: { gte: monthStart } } });
  if (hasSubscription) {
    if (count >= 100) throw new LimitReachedError(100, count);
    return;
  }
  if (invoice.paidAt) return;
  const credit = await tx.invoiceCredit.findFirst({ where: { tenantId, remaining: { gt: 0 } }, orderBy: { purchasedAt: "asc" }, select: { id: true } });
  if (credit) {
    const updated = await tx.invoiceCredit.updateMany({ where: { id: credit.id, remaining: { gt: 0 } }, data: { remaining: { decrement: 1 } } });
    if (updated.count === 1) return;
    throw new Error("Credit was concurrently consumed.");
  }
  if (count >= 3) throw new LimitReachedError(3, count);
}

export async function makeUsageForTenant(tenantId: string, invoiceId?: string) {
  try {
    return { usage: await getMonthlyUsage(tenantId, invoiceId), error: null };
  } catch (error) {
    console.error("Could not retrieve Bizzify entitlement", error);
    return { usage: null, error: "Kontingent konnte nicht abgerufen werden. Bitte versuchen Sie es später erneut." };
  }
}

export type CreditRow = InvoiceCredit;
