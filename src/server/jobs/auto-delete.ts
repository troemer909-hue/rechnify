import type PgBoss from "pg-boss";
import { db } from "@/lib/db";
import { deleteFiles } from "@/lib/storage";

export async function deleteExpiredInvoices(now = new Date()) {
  const invoices = await db.invoice.findMany({
    where: { deletedAt: null, createdAt: { lte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) } },
    select: {
      id: true, tenantId: true, createdAt: true, originalFileKey: true, zugferdFileKey: true, reportFileKey: true,
      tenant: { select: { retentionDays: true, subscription: { select: { status: true, currentPeriodEnd: true } } } },
    },
  });
  let deleted = 0;
  for (const invoice of invoices) {
    const subscription = invoice.tenant.subscription;
    const active = subscription?.status === "active" && (!subscription.currentPeriodEnd || subscription.currentPeriodEnd > now);
    const retentionDays = active ? invoice.tenant.retentionDays : 7;
    const deadline = invoice.createdAt.getTime() + retentionDays * 24 * 60 * 60 * 1000;
    if (deadline > now.getTime()) continue;

    const keys = [...new Set([invoice.originalFileKey, invoice.zugferdFileKey, invoice.reportFileKey].filter((key): key is string => !!key))];
    await deleteFiles(keys);
    const result = await db.invoice.updateMany({ where: { id: invoice.id, tenantId: invoice.tenantId, deletedAt: null }, data: { deletedAt: now } });
    deleted += result.count;
  }
  return deleted;
}

export async function registerAutoDeleteWorker(boss: PgBoss) {
  await boss.schedule("auto-delete", "0 3 * * *", {}, { tz: "UTC" });
  await boss.work("auto-delete", async () => {
    await deleteExpiredInvoices();
  });
}
