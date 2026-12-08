import { db } from "@/lib/db";

export type BizzifyEntitlement = {
  planKey: string;
  planName?: string;
  status?: string;
  currentPeriodEnd?: string | null;
  limits: Record<string, number | null>;
};

type BizzifyResponse = Record<string, unknown>;

class BizzifyHttpError extends Error {
  constructor(message: string, public readonly status: number) { super(message); this.name = "BizzifyHttpError"; }
}

function config() {
  const baseUrl = process.env.BIZZIFY_BASE_URL?.replace(/\/$/, "");
  const appKey = process.env.BIZZIFY_APP_KEY;
  if (!baseUrl || !appKey) throw new Error("Bizzify ist nicht konfiguriert.");
  return { baseUrl, appKey };
}

export class BizzifyClient {
  private async request<T extends BizzifyResponse>(path: string, init: RequestInit = {}): Promise<T> {
    const { baseUrl, appKey } = config();
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", "X-App-Key": appKey, ...init.headers },
      cache: "no-store",
    });
    if (!response.ok) throw new BizzifyHttpError(`Bizzify-Anfrage fehlgeschlagen (${response.status}).`, response.status);
    const json = await response.json() as T | { data?: T };
    return (json && typeof json === "object" && "data" in json && json.data ? json.data : json) as T;
  }

  async provisionAccount(tenantId: string): Promise<string> {
    const result = await this.request<{ accountUuid?: string; uuid?: string }>("/api/v1/rechnify/accounts", {
      method: "POST", body: JSON.stringify({ tenantId }),
    });
    const uuid = result.accountUuid ?? result.uuid;
    if (!uuid) throw new Error("Bizzify hat keine Account-ID zurückgegeben.");
    return uuid;
  }

  async getEntitlement(accountUuid: string): Promise<BizzifyEntitlement | null> {
    try {
      const result = await this.request<BizzifyEntitlement | { entitlement?: BizzifyEntitlement | null }>(`/api/v1/rechnify/entitlements/${encodeURIComponent(accountUuid)}`);
      if ("entitlement" in result) return result.entitlement ?? null;
      if (!("planKey" in result) || typeof result.planKey !== "string") return null;
      return { ...result, limits: result.limits ?? {} };
    } catch (error) {
      if (error instanceof BizzifyHttpError && error.status === 404) return null;
      throw error;
    }
  }

  async createPaymentSession(accountUuid: string, articleKey: string, quantity: number, metadata: Record<string, string>, returnUrls?: { successUrl: string; cancelUrl: string }) {
    const result = await this.request<{ url?: string; sessionId?: string }>("/api/v1/rechnify/payment-sessions", {
      method: "POST", body: JSON.stringify({ accountUuid, articleKey, quantity, metadata, ...returnUrls }),
    });
    if (!result.url || !result.sessionId) throw new Error("Bizzify hat keine Checkout-Sitzung zurückgegeben.");
    return { url: result.url, sessionId: result.sessionId };
  }

  async createSubscriptionSession(accountUuid: string, planKey: string, metadata: Record<string, string>, returnUrls?: { successUrl: string; cancelUrl: string }) {
    const result = await this.request<{ url?: string; sessionId?: string }>("/api/v1/rechnify/payment-sessions", {
      method: "POST", body: JSON.stringify({ accountUuid, planKey, metadata, type: "subscription", ...returnUrls }),
    });
    if (!result.url || !result.sessionId) throw new Error("Bizzify hat keine Abo-Sitzung zurückgegeben.");
    return { url: result.url, sessionId: result.sessionId };
  }

  async createPortalSession(accountUuid: string, returnUrl: string) {
    const result = await this.request<{ url?: string }>("/api/v1/rechnify/portal", {
      method: "POST", body: JSON.stringify({ accountUuid, returnUrl }),
    });
    if (!result.url) throw new Error("Bizzify hat keine Portal-URL zurückgegeben.");
    return { url: result.url };
  }
}

export const bizzify = new BizzifyClient();

export async function ensureBizzifyAccount(tenantId: string) {
  const tenant = await db.tenant.findUnique({ where: { id: tenantId }, select: { bizzifyAccountUuid: true } });
  if (!tenant) throw new Error("Mandant nicht gefunden.");
  if (tenant.bizzifyAccountUuid) return tenant.bizzifyAccountUuid;
  const created = await bizzify.provisionAccount(tenantId);
  await db.tenant.updateMany({ where: { id: tenantId, bizzifyAccountUuid: null }, data: { bizzifyAccountUuid: created } });
  const stored = await db.tenant.findUnique({ where: { id: tenantId }, select: { bizzifyAccountUuid: true } });
  if (!stored?.bizzifyAccountUuid) throw new Error("Bizzify Account konnte nicht am Mandanten gespeichert werden.");
  return stored.bizzifyAccountUuid;
}
