"use client";

import { useCallback, useEffect, useState } from "react";

type DeviceToken = { id: string; label: string; createdAt: string; lastUsedAt: string | null };
type CreatedToken = { token: string; label: string };

function formatDate(value: string) {
  return new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function relativeDate(value: string | null) {
  if (!value) return "Nie";
  const seconds = Math.round((new Date(value).getTime() - Date.now()) / 1000);
  const absolute = Math.abs(seconds);
  const [unit, amount] = absolute < 60 ? ["second", seconds]
    : absolute < 3600 ? ["minute", Math.round(seconds / 60)]
      : absolute < 86400 ? ["hour", Math.round(seconds / 3600)]
        : ["day", Math.round(seconds / 86400)];
  return new Intl.RelativeTimeFormat("de-DE", { numeric: "auto" }).format(amount, unit as Intl.RelativeTimeFormatUnit);
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked — text is selectable */
    }
  }

  return (
    <div>
      <p className="mb-1.5 text-sm font-medium">{label}</p>
      <div className="flex items-center gap-2">
        <code className="flex-1 select-all rounded-md border bg-muted px-3 py-2 text-sm font-mono">{value}</code>
        <button
          type="button"
          onClick={() => void copy()}
          className="shrink-0 rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted"
        >
          {copied ? "Kopiert ✓" : "Kopieren"}
        </button>
      </div>
    </div>
  );
}

export function PrinterSetup({ tenantId, isAdmin }: { tenantId: string; isAdmin: boolean }) {
  const [tokens, setTokens] = useState<DeviceToken[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState<CreatedToken | null>(null);
  const [copied, setCopied] = useState(false);
  const [revokeTarget, setRevokeTarget] = useState<DeviceToken | null>(null);
  const [revoking, setRevoking] = useState(false);

  const reload = useCallback(async () => {
    if (!isAdmin) { setLoading(false); return; }
    setError("");
    try {
      const response = await fetch("/api/auth/device-tokens", { cache: "no-store" });
      const data = await response.json() as { tokens?: DeviceToken[]; error?: string };
      if (!response.ok) throw new Error(data.error ?? "Token-Liste konnte nicht geladen werden.");
      setTokens(data.tokens ?? []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Token-Liste konnte nicht geladen werden.");
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => { void reload(); }, [reload]);

  async function createToken(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/auth/device-tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label }),
      });
      const data = await response.json() as { token?: string; deviceToken?: DeviceToken; error?: string };
      if (!response.ok || !data.token || !data.deviceToken) throw new Error(data.error ?? "Token konnte nicht erstellt werden.");
      setCreated({ token: data.token, label: data.deviceToken.label });
      setLabel("");
      setCreateOpen(false);
      setCopied(false);
      setTokens((current) => [data.deviceToken!, ...current]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Token konnte nicht erstellt werden.");
    } finally {
      setSaving(false);
    }
  }

  async function copyToken() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.token);
      setCopied(true);
    } catch {
      setError("Kopieren wurde vom Browser blockiert. Markiere den Token und kopiere ihn manuell.");
    }
  }

  async function revokeToken() {
    if (!revokeTarget) return;
    setRevoking(true);
    setError("");
    try {
      const response = await fetch(`/api/auth/device-tokens/${encodeURIComponent(revokeTarget.id)}`, { method: "DELETE" });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error ?? "Token konnte nicht widerrufen werden.");
      setTokens((current) => current.filter((token) => token.id !== revokeTarget.id));
      setCreated((current) => current?.label === revokeTarget.label ? null : current);
      setRevokeTarget(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Token konnte nicht widerrufen werden.");
    } finally {
      setRevoking(false);
    }
  }

  return (
    <div className="space-y-10">

      {/* Downloads */}
      <section>
        <h2 className="text-lg font-semibold">1. Installer herunterladen</h2>
        <p className="mt-1 text-sm text-muted-foreground">Lade den Installer für dein Betriebssystem herunter und starte ihn.</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <a
            href="https://github.com/troemer909-hue/rechnify/releases/latest/download/EInvoify-Printer-Setup.exe"
            className="flex items-start gap-4 rounded-xl border bg-card p-5 hover:bg-muted/50 transition-colors"
          >
            <div className="mt-0.5 text-2xl">🪟</div>
            <div>
              <p className="font-semibold">Windows</p>
              <p className="mt-0.5 text-sm text-muted-foreground">EInvoify-Printer-Setup.exe</p>
              <p className="mt-2 text-xs text-primary font-medium">Herunterladen →</p>
            </div>
          </a>
          <a
            href="https://github.com/troemer909-hue/rechnify/releases/latest/download/EInvoify-Printer-macOS.dmg"
            className="flex items-start gap-4 rounded-xl border bg-card p-5 hover:bg-muted/50 transition-colors"
          >
            <div className="mt-0.5 text-2xl">🍎</div>
            <div>
              <p className="font-semibold">macOS</p>
              <p className="mt-0.5 text-sm text-muted-foreground">EInvoify-Printer-macOS.dmg</p>
              <p className="mt-2 text-xs text-primary font-medium">Herunterladen →</p>
            </div>
          </a>
        </div>
      </section>

      {/* Zugangsdaten */}
      <section>
        <h2 className="text-lg font-semibold">2. Zugangsdaten</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Der Installer fragt nach diesen Werten. Halte sie bereit.
        </p>
        <div className="mt-4 space-y-4 rounded-xl border bg-card p-5">
          <CopyField label="Tenant-ID" value={tenantId} />
          <div>
            <p className="mb-1.5 text-sm font-medium">Drucker-Token (API-Key)</p>
            <p className="text-sm text-muted-foreground">
              {isAdmin
                ? "Erstelle unten einen neuen Token und kopiere ihn beim Einrichten des Druckers."
                : "Wende dich an deinen Administrator, um einen Drucker-Token zu erhalten."}
            </p>
          </div>
        </div>
      </section>

      {/* Token-Management — nur Admins */}
      {isAdmin && (
        <section className="space-y-5">
          <div>
            <h2 className="text-lg font-semibold">3. Drucker-Tokens verwalten</h2>
            <p className="mt-1 text-sm text-muted-foreground">Jeder installierte Drucker sollte einen eigenen Token erhalten. Tokens werden nur einmal vollständig angezeigt.</p>
          </div>

          {error && <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">{error}</p>}

          {created && (
            <section role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 p-5 text-emerald-950">
              <h3 className="font-semibold">Token erstellt: {created.label}</h3>
              <p className="mt-1 text-sm">Dieser Token wird nicht erneut angezeigt. Kopiere ihn jetzt in den Installer.</p>
              <div className="mt-4 flex flex-col gap-3 sm:flex-row">
                <code className="min-w-0 flex-1 select-all break-all rounded-md border border-emerald-300 bg-white p-3 text-sm">{created.token}</code>
                <button type="button" onClick={() => void copyToken()} className="rounded-md bg-emerald-900 px-4 py-2 text-sm font-semibold text-white">
                  {copied ? "Kopiert" : "Token kopieren"}
                </button>
              </div>
              <p className="mt-3 text-xs">Bewahre den Token sicher auf. Nach dem Schließen ist er nicht wieder abrufbar.</p>
            </section>
          )}

          <div className="flex justify-end">
            <button type="button" onClick={() => setCreateOpen(true)} className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">
              Neuen Token erstellen
            </button>
          </div>

          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full min-w-[620px] text-left text-sm">
              <thead className="border-b bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">Label</th>
                  <th className="px-4 py-3 font-medium">Erstellt</th>
                  <th className="px-4 py-3 font-medium">Zuletzt genutzt</th>
                  <th className="px-4 py-3 text-right font-medium">Aktion</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {loading && <tr><td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">Token werden geladen …</td></tr>}
                {!loading && tokens.map((token) => (
                  <tr key={token.id}>
                    <td className="px-4 py-3 font-medium">{token.label}</td>
                    <td className="px-4 py-3">{formatDate(token.createdAt)}</td>
                    <td className="px-4 py-3">{relativeDate(token.lastUsedAt)}</td>
                    <td className="px-4 py-3 text-right">
                      <button type="button" onClick={() => setRevokeTarget(token)} className="rounded-md border border-red-300 px-3 py-1.5 text-sm font-medium text-red-800 hover:bg-red-50">
                        Widerrufen
                      </button>
                    </td>
                  </tr>
                ))}
                {!loading && tokens.length === 0 && (
                  <tr><td colSpan={4} className="px-4 py-8 text-center text-muted-foreground">Es wurden noch keine Drucker-Tokens erstellt.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Modals */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="presentation">
          <section role="dialog" aria-modal="true" aria-labelledby="device-token-create-title" className="w-full max-w-md rounded-xl border bg-background p-6 shadow-xl">
            <h2 id="device-token-create-title" className="text-xl font-semibold">Neuen Drucker-Token erstellen</h2>
            <p className="mt-2 text-sm text-muted-foreground">Wähle einen Namen, an dem du diesen Drucker später erkennst.</p>
            <form onSubmit={createToken} className="mt-5 space-y-4">
              <label className="block space-y-2 text-sm font-medium">
                Token-Name
                <input autoFocus required maxLength={120} value={label} onChange={(event) => setLabel(event.target.value)} placeholder="Büro-PC Thomas" className="w-full rounded-md border bg-background px-3 py-2 font-normal" />
              </label>
              <div className="flex justify-end gap-3">
                <button type="button" disabled={saving} onClick={() => setCreateOpen(false)} className="rounded-md border px-4 py-2 text-sm">Abbrechen</button>
                <button type="submit" disabled={saving || !label.trim()} className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">
                  {saving ? "Wird erstellt …" : "Erstellen"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {revokeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="presentation">
          <section role="alertdialog" aria-modal="true" aria-labelledby="device-token-revoke-title" className="w-full max-w-md rounded-xl border bg-background p-6 shadow-xl">
            <h2 id="device-token-revoke-title" className="text-xl font-semibold">Token widerrufen?</h2>
            <p className="mt-2 text-sm text-muted-foreground">„{revokeTarget.label}" kann danach keine Rechnungen mehr einreichen. Der Widerruf kann nicht rückgängig gemacht werden.</p>
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" disabled={revoking} onClick={() => setRevokeTarget(null)} className="rounded-md border px-4 py-2 text-sm">Abbrechen</button>
              <button type="button" disabled={revoking} onClick={() => void revokeToken()} className="rounded-md bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                {revoking ? "Wird widerrufen …" : "Widerrufen"}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
