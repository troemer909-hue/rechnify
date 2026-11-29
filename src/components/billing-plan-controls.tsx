"use client";

import { useState } from "react";

export function BillingPlanControls({ canManage, hasSubscription }: { canManage: boolean; hasSubscription: boolean }) {
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  async function open(path: string) {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(path, { method: "POST" });
      const result = await response.json() as { url?: string; error?: string };
      if (!response.ok || !result.url) throw new Error(result.error ?? "Der Vorgang konnte nicht gestartet werden.");
      window.location.assign(result.url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Der Vorgang konnte nicht gestartet werden.");
      setLoading(false);
    }
  }
  if (!canManage) return null;
  return <div className="mt-3 flex flex-wrap items-center gap-3">
    {hasSubscription
      ? <button type="button" disabled={loading} onClick={() => void open("/api/billing/portal")} className="rounded-md border px-3 py-2 text-sm font-medium disabled:opacity-50">Abo verwalten</button>
      : <button type="button" disabled={loading} onClick={() => void open("/api/billing/subscribe")} className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">Monatspauschale abonnieren (14,90 €/Monat)</button>}
    {loading && <span className="text-sm text-muted-foreground">Wird geöffnet…</span>}
    {error && <span role="alert" className="text-sm text-red-700">{error}</span>}
  </div>;
}
