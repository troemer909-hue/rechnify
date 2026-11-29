import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import type PgBoss from "pg-boss";
import { db } from "@/lib/db";
import { S3_BUCKET, s3 } from "@/lib/s3";

function isMissingObject(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: string; Code?: string; $metadata?: { httpStatusCode?: number } };
  return candidate.name === "NoSuchKey" || candidate.name === "NotFound" || candidate.Code === "NoSuchKey" || candidate.$metadata?.httpStatusCode === 404;
}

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
    const outcomes = await Promise.allSettled(keys.map((Key) => s3.send(new DeleteObjectCommand({ Bucket: S3_BUCKET, Key }))));
    const failed = outcomes.filter((outcome): outcome is PromiseRejectedResult => outcome.status === "rejected" && !isMissingObject(outcome.reason));
    if (failed.length) {
      console.error("Invoice files could not all be deleted; will retry", { invoiceId: invoice.id, errors: failed.map((result) => result.reason) });
      continue;
    }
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
