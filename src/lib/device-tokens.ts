import { randomBytes } from "node:crypto";
import { compare, hash } from "bcryptjs";
import { db } from "@/lib/db";

const DEVICE_TOKEN_PATTERN = /^einv_[a-f0-9]{64}$/i;
const DUMMY_BCRYPT_HASH = hash("invalid-device-token", 10);

export type DeviceCredential =
  | { kind: "none" }
  | { kind: "invalid" }
  | { kind: "valid"; tenantId: string; tokenId: string };

export function createDeviceToken() {
  return `einv_${randomBytes(32).toString("hex")}`;
}

export async function storeDeviceToken(token: string) {
  return hash(token, 10);
}

export async function authenticateDeviceCredential(authorization: string | null, tenantId: string | null): Promise<DeviceCredential> {
  if (!authorization) return { kind: "none" };
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  const token = match?.[1]?.trim();
  if (!token || !DEVICE_TOKEN_PATTERN.test(token) || !tenantId) {
    await compare(token ?? "", await DUMMY_BCRYPT_HASH);
    return { kind: "invalid" };
  }
  const records = await db.deviceToken.findMany({
    where: { tenantId, revokedAt: null },
    select: { id: true, tenantId: true, tokenHash: true },
  });
  for (const record of records) {
    if (await compare(token, record.tokenHash)) {
      const updated = await db.deviceToken.updateMany({ where: { id: record.id, revokedAt: null }, data: { lastUsedAt: new Date() } });
      if (updated.count === 1) return { kind: "valid", tenantId: record.tenantId, tokenId: record.id };
      return { kind: "invalid" };
    }
  }
  if (records.length === 0) await compare(token, await DUMMY_BCRYPT_HASH);
  return { kind: "invalid" };
}
