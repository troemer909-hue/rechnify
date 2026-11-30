import Link from "next/link";
import { InvoiceStatus } from "@prisma/client";
import { BillingPlanControls } from "@/components/billing-plan-controls";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getSession } from "@/lib/session";

const statuses = ["REVIEW", "GENERATING", "DONE", "FAILED"] as const;

const statusConfig: Record<string, { label: string; className: string }> = {
  UPLOADED:   { label: "Hochgeladen",   className: "bg-muted text-muted-foreground" },
  EXTRACTING: { label: "Wird gelesen",  className: "bg-blue-50 text-blue-700" },
  REVIEW:     { label: "Prüfung",       className: "bg-amber-50 text-amber-700" },
  CONFIRMED:  { label: "Freigegeben",   className: "bg-teal-50 text-teal-700" },
  GENERATING: { label: "Wird erstellt", className: "bg-blue-50 text-blue-700" },
  DONE:       { label: "Fertig",        className: "bg-green-50 text-green-700" },
  FAILED:     { label: "Fehler",        className: "bg-red-50 text-red-700" },
};

const statusFilterLabel: Record<(typeof statuses)[number], string> = {
  REVIEW: "Prüfung",
  GENERATING: "Wird erstellt",
  DONE: "Fertig",
  FAILED: "Fehlgeschlagen",
};

function invoiceNo(value: unknown): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "—";
  const obj = value as Record<string, unknown>;
  if (typeof obj.invoiceNumber === "string") return obj.invoiceNumber;
  const fields = obj.fields;
  if (fields && typeof fields === "object" && "invoiceNumber" in fields && typeof (fields as Record<string, unknown>).invoiceNumber === "string") {
    return (fields as Record<string, string>).invoiceNumber;
  }
  return "—";
}

function docName(key: string) {
  return key.split("/").pop() ?? key;
}

function daysLeft(createdAt: Date, retentionDays: number) {
  return Math.max(0, Math.ceil((createdAt.getTime() + retentionDays * 86400000 - Date.now()) / 86400000));
}

export default async function InvoiceHistoryPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; status?: string }>;
}) {
  const session = await getSession();
  if (!session?.activeTenantId) redirect("/app/settings/tenant");

  const params = await searchParams;
  const requestedPage = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);
  const status = statuses.includes(params.status as (typeof statuses)[number])
    ? (params.status as (typeof statuses)[number])
    : undefined;

  const where = {
    tenantId: session.activeTenantId,
    deletedAt: null,
    ...(status ? { status: status as InvoiceStatus } : {}),
  };

  const [total, tenant] = await Promise.all([
    db.invoice.count({ where }),
    db.tenant.findUnique({
      where: { id: session.activeTenantId },
      select: {
        retentionDays: true,
        subscription: { select: { status: true, currentPeriodEnd: true } },
        memberships: { where: { userId: session.userId }, select: { role: true }, take: 1 },
      },
    }),
  ]);

  const pageCount = Math.max(1, Math.ceil(total / 20));
  const page = Math.min(requestedPage, pageCount);

  const invoices = await db.invoice.findMany({
    where,
    orderBy: { createdAt: "desc" },
    skip: (page - 1) * 20,
    take: 20,
    select: {
      id: true,
      originalFileKey: true,
      status: true,
      confirmedBy: true,
      confirmedAt: true,
      createdAt: true,
      confirmedData: true,
      extractedData: true,
    },
  });

  const confirmedBy = [...new Set(invoices.map((i) => i.confirmedBy).filter((id): id is string => !!id))];
  const users = confirmedBy.length
    ? await db.user.findMany({ where: { id: { in: confirmedBy } }, select: { id: true, name: true, email: true } })
    : [];
  const userLabels = new Map(users.map((u) => [u.id, u.name ?? u.email]));

  const now = new Date();
  const activeSubscription =
    (tenant?.subscription?.status === "active" && (!tenant.subscription.currentPeriodEnd || tenant.subscription.currentPeriodEnd > now)) ||
    (tenant?.subscription?.status === "canceled" && !!tenant.subscription.currentPeriodEnd && tenant.subscription.currentPeriodEnd > now);
  const retentionDays = activeSubscription ? (tenant?.retentionDays ?? 30) : 7;

  const canManage = ["OWNER", "ADMIN"].includes(tenant?.memberships[0]?.role ?? "");

  return (
    <main className="min-h-screen px-6 py-10">
      {/* Header */}
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
            Rechnungen
          </p>
          <h1 className="mt-2 font-heading text-3xl font-normal tracking-tight text-foreground">
            Verarbeitungsverlauf
          </h1>
        </div>
        <Link
          href="/app/invoices/new"
          className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:opacity-90"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14 10v3a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-3" />
            <polyline points="11 5 8 2 5 5" />
            <line x1="8" y1="2" x2="8" y2="10" />
          </svg>
          Rechnung hochladen
        </Link>
      </header>

      {/* Billing card */}
      <section className="mb-6 rounded-2xl border bg-card p-5">
        <h2 className="text-sm font-semibold text-foreground">Abrechnung</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {activeSubscription
            ? "Monatspauschale aktiv (bis zu 100 Rechnungen pro Monat)."
            : "Kostenloses Kontingent: 3 Rechnungen pro Monat. Weitere Rechnungen können einzeln oder als Paket bezahlt werden."}
        </p>
        <BillingPlanControls canManage={canManage} hasSubscription={!!activeSubscription} />
      </section>

      {/* Filter */}
      <form className="mb-4 flex items-center gap-3">
        <label htmlFor="status" className="text-sm font-medium text-foreground">
          Status
        </label>
        <select
          id="status"
          name="status"
          defaultValue={status ?? ""}
          className="rounded-lg border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
        >
          <option value="">Alle Status</option>
          {statuses.map((value) => (
            <option key={value} value={value}>
              {statusFilterLabel[value]}
            </option>
          ))}
        </select>
        <button
          type="submit"
          className="rounded-lg border bg-card px-3 py-2 text-sm font-medium hover:bg-muted"
        >
          Filtern
        </button>
      </form>

      {/* Table */}
      <div className="overflow-hidden rounded-2xl border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[800px] text-left text-sm">
            <thead>
              <tr className="border-b bg-muted/40">
                {["Dateiname", "Rechnungsnummer", "Status", "Bearbeiter", "Freigabe", "Erstellt", "Löschen in"].map(
                  (title) => (
                    <th
                      key={title}
                      className="px-4 py-3 text-xs font-medium uppercase tracking-wide text-muted-foreground"
                    >
                      {title}
                    </th>
                  )
                )}
              </tr>
            </thead>
            <tbody className="divide-y">
              {invoices.map((invoice) => {
                const href =
                  invoice.status === "DONE"
                    ? `/app/invoices/${invoice.id}/result`
                    : `/app/invoices/${invoice.id}/review`;
                const cfg = statusConfig[invoice.status] ?? {
                  label: invoice.status,
                  className: "bg-muted text-muted-foreground",
                };
                return (
                  <tr key={invoice.id} className="transition-colors hover:bg-muted/30">
                    <td className="px-4 py-3">
                      <Link href={href} className="font-medium hover:underline">
                        {docName(invoice.originalFileKey)}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {invoiceNo(invoice.confirmedData ?? invoice.extractedData)}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${cfg.className}`}>
                        {cfg.label}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {invoice.confirmedBy ? (userLabels.get(invoice.confirmedBy) ?? "—") : "—"}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {invoice.confirmedAt?.toLocaleDateString("de-DE") ?? "—"}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {invoice.createdAt.toLocaleDateString("de-DE")}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {invoice.status === "DONE" ? `${daysLeft(invoice.createdAt, retentionDays)} Tage` : "—"}
                    </td>
                  </tr>
                );
              })}
              {!invoices.length && (
                <tr>
                  <td colSpan={7} className="px-4 py-14 text-center text-sm text-muted-foreground">
                    Keine Rechnungen gefunden.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination */}
      <div className="mt-4 flex items-center justify-between text-sm text-muted-foreground">
        <span>
          Seite {page} von {pageCount} · {total} Rechnungen
        </span>
        <div className="flex gap-2">
          {page > 1 && (
            <Link
              className="rounded-lg border bg-card px-3 py-2 text-sm hover:bg-muted"
              href={`/app/invoices?page=${page - 1}${status ? `&status=${status}` : ""}`}
            >
              Zurück
            </Link>
          )}
          {page < pageCount && (
            <Link
              className="rounded-lg border bg-card px-3 py-2 text-sm hover:bg-muted"
              href={`/app/invoices?page=${page + 1}${status ? `&status=${status}` : ""}`}
            >
              Weiter
            </Link>
          )}
        </div>
      </div>
    </main>
  );
}
