"use server";

import { randomUUID } from "node:crypto";
import { TenantRole } from "@prisma/client";
import { fileTypeFromBuffer } from "file-type";
import { z } from "zod";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { getQueue } from "@/lib/queue";
import { writeBuffer, deleteFile } from "@/lib/storage";
import { requireRole, UnauthorizedError } from "@/lib/rbac";

const MAX_FILE_SIZE = 25 * 1024 * 1024;
const uploadTypeSchema = z.enum(["new", "amendment"]);
const originalInvoiceRefSchema = z.object({
  number: z.string().trim().min(1).max(120),
  date: z.string().date(),
});
const tenantIdSchema = z.string().min(1).max(191);
const supportedMimeTypes = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

export type UploadResult =
  | { invoiceId: string; storageWarning?: string }
  | { error: string; status: number };

async function cleanUpUpload(invoiceId: string, tenantId: string, key: string) {
  try {
    await db.invoice.deleteMany({ where: { id: invoiceId, tenantId } });
  } catch (error) {
    console.error("Could not remove invoice after failed upload", error);
  }
  try {
    await deleteFile(key);
  } catch (error) {
    console.error("Could not remove uploaded file after failed upload", error);
  }
}

export async function uploadInvoice(formData: FormData, deviceAuth?: { tenantId: string }): Promise<UploadResult> {
  const fileValue = formData.get("file");
  if (!(fileValue instanceof File) || fileValue.size === 0) {
    return { error: "Bitte wähle eine PDF- oder DOCX-Datei aus.", status: 400 };
  }
  if (fileValue.size > MAX_FILE_SIZE) {
    return { error: "Die Datei darf höchstens 25 MB groß sein.", status: 413 };
  }

  const tenantIdResult = tenantIdSchema.safeParse(formData.get("tenantId"));
  const uploadTypeResult = uploadTypeSchema.safeParse(formData.get("type"));
  if (!tenantIdResult.success || !uploadTypeResult.success) {
    return { error: "Die Upload-Angaben sind ungültig.", status: 400 };
  }
  const originalInvoiceRefResult =
    uploadTypeResult.data === "amendment"
      ? originalInvoiceRefSchema.safeParse({
          number: formData.get("originalInvoiceNumber"),
          date: formData.get("originalInvoiceDate"),
        })
      : null;
  if (originalInvoiceRefResult && !originalInvoiceRefResult.success) {
    return { error: "Bitte gib eine gültige Rechnungsnummer und ein Rechnungsdatum des Originals an.", status: 400 };
  }

  let authenticatedTenantId: string;
  if (deviceAuth) {
    authenticatedTenantId = deviceAuth.tenantId;
    if (tenantIdResult.data !== authenticatedTenantId) {
      return { error: "Der ausgewählte Mandant stimmt nicht mit dem Device-Token überein.", status: 403 };
    }
  } else {
    let context;
    try {
      context = await requireRole(TenantRole.EDITOR);
    } catch (error) {
      if (error instanceof UnauthorizedError) {
        return { error: "Du darfst in diesem Mandanten keine Rechnungen hochladen.", status: 403 };
      }
      throw error;
    }
    authenticatedTenantId = context.tenantId;
    if (tenantIdResult.data !== authenticatedTenantId) {
      return { error: "Der ausgewählte Mandant stimmt nicht mit deiner Sitzung überein.", status: 403 };
    }
  }

  // Quota check
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const [tenant, storageAggregate] = await Promise.all([
    db.tenant.findUnique({
      where: { id: authenticatedTenantId },
      select: {
        subscription: { select: { status: true, currentPeriodEnd: true } },
        _count: { select: { invoices: { where: { deletedAt: null, createdAt: { gte: monthStart } } } } },
      },
    }),
    db.invoice.aggregate({
      where: { tenantId: authenticatedTenantId, deletedAt: null },
      _sum: { originalFileSizeBytes: true },
    }),
  ]);
  const activeSubscription =
    (tenant?.subscription?.status === "active" &&
      (!tenant.subscription.currentPeriodEnd || tenant.subscription.currentPeriodEnd > now)) ||
    (tenant?.subscription?.status === "canceled" &&
      !!tenant.subscription.currentPeriodEnd &&
      tenant.subscription.currentPeriodEnd > now);
  const invoiceLimit = activeSubscription ? 100 : 3;
  const invoiceUsed = tenant?._count?.invoices ?? 0;
  if (invoiceUsed >= invoiceLimit) {
    return {
      error: `Du hast dein monatliches Limit von ${invoiceLimit} Rechnungen erreicht.`,
      status: 429,
    };
  }
  const storageLimitMb = activeSubscription
    ? env.SUBSCRIPTION_STORAGE_LIMIT_MB
    : env.FREE_STORAGE_LIMIT_MB;
  const storageLimitBytes = storageLimitMb * 1024 * 1024;
  const storageUsedBytes = storageAggregate._sum.originalFileSizeBytes ?? 0;

  const buffer = Buffer.from(await fileValue.arrayBuffer());
  const detected = await fileTypeFromBuffer(buffer);
  if (!detected || !supportedMimeTypes.has(detected.mime)) {
    return { error: "Nur echte PDF- und DOCX-Dateien werden unterstützt.", status: 415 };
  }

  // Storage quota check (after buffer size is known)
  let storageWarning: string | undefined;
  if (storageUsedBytes + buffer.byteLength > storageLimitBytes) {
    if (activeSubscription) {
      return {
        error: `Dein Speicherlimit von ${storageLimitMb >= 1024 ? `${storageLimitMb / 1024} GB` : `${storageLimitMb} MB`} ist erreicht. Lösche alte Rechnungen oder erweitere dein Kontingent.`,
        status: 429,
      };
    }
    // Free tier: warn but allow
    storageWarning = `Dein Speicherlimit von ${storageLimitMb} MB ist erreicht. Upgrade auf ein Abo für mehr Speicher.`;
  }

  const invoiceId = randomUUID();
  const key = `${authenticatedTenantId}/${invoiceId}/original.${detected.ext}`;
  try {
    await writeBuffer(key, buffer);
  } catch (error) {
    console.error("Invoice file write failed", error);
    return { error: "Die Datei konnte nicht gespeichert werden. Bitte versuche es erneut.", status: 502 };
  }

  try {
    await db.invoice.create({
      data: {
        id: invoiceId,
        tenantId: authenticatedTenantId,
        status: "UPLOADED",
        originalFileKey: key,
        originalFileType: detected.ext,
        originalFileSizeBytes: buffer.byteLength,
        isAmendment: uploadTypeResult.data === "amendment",
        originalInvoiceRef: originalInvoiceRefResult?.success ? originalInvoiceRefResult.data : undefined,
      },
    });

    const boss = await getQueue();
    const jobName = detected.ext === "pdf" ? "extract-pdf-text" : "extract-docx";
    const jobId = await boss.send(jobName, {
      invoiceId,
      tenantId: authenticatedTenantId,
      originalFileKey: key,
      originalFileType: detected.ext,
    });
    if (!jobId) throw new Error("The extraction job could not be queued.");
  } catch (error) {
    console.error("Invoice record or extraction job creation failed", error);
    await cleanUpUpload(invoiceId, authenticatedTenantId, key);
    return { error: "Die Datei wurde gespeichert, konnte aber nicht zur Verarbeitung eingereiht werden.", status: 503 };
  }

  return { invoiceId, ...(storageWarning ? { storageWarning } : {}) };
}
