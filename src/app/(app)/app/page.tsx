import Link from "next/link";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getSession } from "@/lib/session";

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

const statusConfig = {
  UPLOADED:   { label: "Hochgeladen",    className: "bg-muted text-muted-foreground" },
  EXTRACTING: { label: "Wird gelesen",   className: "bg-blue-50 text-blue-700" },
  REVIEW:     { label: "Prüfung",        className: "bg-amber-50 text-amber-700" },
  CONFIRMED:  { label: "Freigegeben",    className: "bg-teal-50 text-teal-700" },
  GENERATING: { label: "Wird erstellt",  className: "bg-blue-50 text-blue-700" },
  DONE:       { label: "Fertig",         className: "bg-green-50 text-green-700" },
  FAILED:     { label: "Fehler",         className: "bg-red-50 text-red-700" },
} as const;

export default async function DashboardPage() {
  const session = await getSession();
  if (!session) return null;
  if (!session.activeTenantId) redirect("/app/settings/tenant");

  const tenantId = session.activeTenantId;

  const [tenant, statusCounts, recentInvoices] = await Promise.all([
    db.tenant.findFirst({
      where: { id: tenantId, memberships: { some: { userId: session.userId } } },
      select: { name: true },
    }),
    db.invoice.groupBy({
      by: ["status"],
      where: { tenantId, deletedAt: null },
      _count: { _all: true },
    }),
    db.invoice.findMany({
      where: { tenantId, deletedAt: null },
      orderBy: { createdAt: "desc" },
      take: 8,
      select: { id: true, status: true, originalFileKey: true, confirmedData: true, extractedData: true, createdAt: true },
    }),
  ]);

  if (!tenant) redirect("/app/settings/tenant");

  const countByStatus = Object.fromEntries(statusCounts.map((s) => [s.status, s._count._all]));
  const total = statusCounts.reduce((sum, s) => sum + s._count._all, 0);
  const done = countByStatus.DONE ?? 0;
  const pending = (countByStatus.REVIEW ?? 0) + (countByStatus.UPLOADED ?? 0) + (countByStatus.EXTRACTING ?? 0) + (countByStatus.CONFIRMED ?? 0) + (countByStatus.GENERATING ?? 0);

  const firstName = session.user?.name?.split(" ")[0] ?? session.user?.email?.split("@")[0] ?? "dort";

  return (
    <main className="min-h-screen px-6 py-10">
      {/* Header */}
      <header className="mb-8">
        <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
          {tenant.name}
        </p>
        <h1 className="mt-2 font-heading text-3xl font-normal tracking-tight text-foreground">
          Willkommen, {firstName}
        </h1>
      </header>

      {/* Stat cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard
          label="Rechnungen gesamt"
          value={total}
          icon={<IconDocument />}
          href="/app/invoices"
        />
        <StatCard
          label="ZUGFeRD fertig"
          value={done}
          icon={<IconCheck />}
          href="/app/invoices?status=DONE"
          accent
        />
        <StatCard
          label="In Bearbeitung"
          value={pending}
          icon={<IconClock />}
          href="/app/invoices?status=REVIEW"
        />
      </div>

      {/* Recent invoices */}
      <section className="mt-8">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-foreground">Zuletzt hochgeladen</h2>
          <Link href="/app/invoices" className="text-xs font-medium text-primary hover:underline">
            Alle anzeigen →
          </Link>
        </div>

        {recentInvoices.length === 0 ? (
          <div className="rounded-2xl border bg-card p-12 text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <IconDocument size={24} />
            </div>
            <p className="font-medium text-foreground">Noch keine Rechnungen</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Laden Sie Ihre erste Rechnung hoch und wir erstellen die ZUGFeRD-Datei automatisch.
            </p>
            <Link
              href="/app/invoices/new"
              className="mt-6 inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:opacity-90"
            >
              Rechnung hochladen
            </Link>
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl border bg-card">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b bg-muted/40">
                  <th className="px-4 py-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Datei
                  </th>
                  <th className="px-4 py-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Rechnungsnr.
                  </th>
                  <th className="px-4 py-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Status
                  </th>
                  <th className="px-4 py-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Datum
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {recentInvoices.map((invoice) => {
                  const href =
                    invoice.status === "DONE"
                      ? `/app/invoices/${invoice.id}/result`
                      : `/app/invoices/${invoice.id}/review`;
                  const cfg = statusConfig[invoice.status as keyof typeof statusConfig] ?? {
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
                        {invoice.createdAt.toLocaleDateString("de-DE")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Quick upload CTA (only if there are already invoices) */}
      {recentInvoices.length > 0 && (
        <div className="mt-6">
          <Link
            href="/app/invoices/new"
            className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            <IconUpload size={15} />
            Neue Rechnung hochladen
          </Link>
        </div>
      )}
    </main>
  );
}

function StatCard({
  label,
  value,
  icon,
  href,
  accent,
}: {
  label: string;
  value: number;
  icon: React.ReactNode;
  href: string;
  accent?: boolean;
}) {
  return (
    <Link
      href={href}
      className={`group flex items-center gap-4 rounded-2xl border p-5 transition-shadow hover:shadow-sm ${accent ? "border-primary/20 bg-primary/5" : "bg-card"}`}
    >
      <div
        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${accent ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}
      >
        {icon}
      </div>
      <div>
        <p className="text-2xl font-semibold tabular-nums text-foreground">{value}</p>
        <p className="text-xs text-muted-foreground">{label}</p>
      </div>
    </Link>
  );
}

function IconDocument({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 1H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V6L9 1z" />
      <polyline points="9 1 9 6 14 6" />
    </svg>
  );
}

function IconCheck({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="8" cy="8" r="7" />
      <polyline points="5 8 7 10 11 6" />
    </svg>
  );
}

function IconClock({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="8" cy="8" r="7" />
      <polyline points="8 4 8 8 11 10" />
    </svg>
  );
}

function IconUpload({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 10v3a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-3" />
      <polyline points="11 5 8 2 5 5" />
      <line x1="8" y1="2" x2="8" y2="10" />
    </svg>
  );
}
