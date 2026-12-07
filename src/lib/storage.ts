import { promises as fs } from "node:fs";
import path from "node:path";
import { db } from "@/lib/db";

export const STORAGE_PATH = process.env.STORAGE_PATH ?? "/var/invoices";
const QUOTA_BYTES = Number(process.env.STORAGE_QUOTA_BYTES ?? 500 * 1024 * 1024);

export class QuotaExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuotaExceededError";
  }
}

function localPath(key: string): string {
  const safe = path.normalize(key).replace(/^(\.\.[/\\])+/, "");
  return path.join(STORAGE_PATH, safe);
}

export async function uploadBuffer(key: string, buffer: Buffer | Uint8Array, _contentType?: string): Promise<void> {
  const dest = localPath(key);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.writeFile(dest, buffer);
}

export async function downloadBuffer(key: string): Promise<Buffer> {
  return fs.readFile(localPath(key));
}

export async function deleteFile(key: string): Promise<void> {
  try {
    await fs.unlink(localPath(key));
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}

export async function getFileSize(key: string): Promise<number> {
  try {
    const stat = await fs.stat(localPath(key));
    return stat.size;
  } catch {
    return 0;
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export async function checkQuota(tenantId: string, additionalBytes: number): Promise<void> {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { storageUsedBytes: true } });
  if (!tenant) throw new Error("Tenant not found");
  if (Number(tenant.storageUsedBytes) + additionalBytes > QUOTA_BYTES) {
    throw new QuotaExceededError(
      `Speicherplatz aufgebraucht. Limit: ${formatBytes(QUOTA_BYTES)}, Verwendet: ${formatBytes(Number(tenant.storageUsedBytes))}`,
    );
  }
}

export async function incrementStorage(tenantId: string, bytes: number): Promise<void> {
  if (bytes <= 0) return;
  await db.tenant.update({ where: { id: tenantId }, data: { storageUsedBytes: { increment: BigInt(bytes) } } });
}

export async function decrementStorage(tenantId: string, bytes: number): Promise<void> {
  if (bytes <= 0) return;
  await db.tenant.update({ where: { id: tenantId }, data: { storageUsedBytes: { decrement: BigInt(bytes) } } });
}
