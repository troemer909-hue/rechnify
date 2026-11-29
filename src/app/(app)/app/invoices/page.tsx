import Link from "next/link";
import { InvoiceStatus } from "@prisma/client";
import { BillingPlanControls } from "@/components/billing-plan-controls";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getSession } from "@/lib/session";

const statuses = ["REVIEW", "GENERATING", "DONE", "FAILED"] as const;
const statusLabel: Record<(typeof statuses)[number], string> = {
  REVIEW: "Prüfung", GENERATING: "Wird erstellt", DONE: "Fertig", FAILED: "Fehlgeschlagen",
};
const statusColor: Record<(typeof statuses)[number], string> = {
  REVIEW: "bg-blue-100 text-blue-800", GENERATING: "bg-yellow-100 text-yellow-900", DONE: "bg-green-100 text-green-800", FAILED: "bg-red-100 text-red-800",
};
function invoiceNo(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "—";
  const obj = value as Record<string, unknown>;
  const confirmed = obj.invoiceNumber;
  if (typeof confirmed === "string") return confirmed;
  const fields = obj.fields;
  return fields && typeof fields === "object" && "invoiceNumber" in fields && typeof fields.invoiceNumber === "string" ? fields.invoiceNumber : "—";
}
function docName(key: string) { return key.split("/").pop() ?? key; }
function daysLeft(createdAt: Date, retentionDays: number) {
  return Math.max(0, Math.ceil((createdAt.getTime() + retentionDays * 86400000 - Date.now()) / 86400000));
}

export default async function InvoiceHistoryPage({ searchParams }: { searchParams: Promise<{ page?: string; status?: string }> }) {
  const session = await getSession();
  if (!session?.activeTenantId) redirect("/app/settings/tenant");
  const params = await searchParams;
  const requestedPage = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);
  const status = statuses.includes(params.status as (typeof statuses)[number]) ? params.status as (typeof statuses)[number] : undefined;
  const where = { tenantId: session.activeTenantId, deletedAt: null, ...(status ? { status: status as InvoiceStatus } : {}) };
  const [total, tenant] = await Promise.all([
    db.invoice.count({ where }),
    db.tenant.findUnique({ where: { id: session.activeTenantId }, select: { retentionDays: true, subscription: { select: { status: true, currentPeriodEnd: true } }, memberships: { where: { userId: session.userId }, select: { role: true }, take: 1 } } }),
  ]);
  const pageCount = Math.max(1, Math.ceil(total / 20));
  const page = Math.min(requestedPage, pageCount);
  const invoices = await db.invoice.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * 20, take: 20, select: { id: true, originalFileKey: true, status: true, confirmedBy: true, confirmedAt: true, createdAt: true, confirmedData: true, extractedData: true } });
  const confirmedBy = [...new Set(invoices.map((invoice) => invoice.confirmedBy).filter((id): id is string => !!id))];
  const users = confirmedBy.length ? await db.user.findMany({ where: { id: { in: confirmedBy } }, select: { id: true, name: true, email: true } }) : [];
  const userLabels = new Map(users.map((user) => [user.id, user.name || user.email]));
  const now = new Date();
  const activeSubscription = tenant?.subscription?.status === "active" && (!tenant.subscription.currentPeriodEnd || tenant.subscription.currentPeriodEnd > now)
    || tenant?.subscription?.status === "canceled" && !!tenant.subscription.currentPeriodEnd && tenant.subscription.currentPeriodEnd > now;
  const retentionDays = activeSubscription ? tenant?.retentionDays ?? 30 : 7;

  return <main className="mx-auto max-w-6xl px-6 py-12">
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div><p className="text-sm font-semibold text-muted-foreground">Rechnify · Rechnungen</p><h1 className="mt-2 text-3xl font-semibold">Verarbeitungsverlauf</h1></div>
      <Link href="/app/invoices/new" className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">Rechnung hochladen</Link>
    </header>
    <section className="mt-6 rounded-xl border bg-card p-5">
      <h2 className="font-semibold">Abrechnung</h2>
      <p className="mt-1 text-sm text-muted-foreground">{activeSubscription ? "Monatspauschale aktiv (bis zu 100 Rechnungen pro Monat)." : "Kostenloses Kontingent: 3 Rechnungen pro Monat. Weitere Rechnungen können einzeln oder als Paket bezahlt werden."}</p>
      <BillingPlanControls canManage={["OWNER", "ADMIN"].includes(tenant?.memberships[0]?.role ?? "")} hasSubscription={!!activeSubscription} />
    </section>
    <form className="mt-6 flex items-center gap-3">
      <label htmlFor="status" className="text-sm font-medium">Status</label>
      <select id="status" name="status" defaultValue={status ?? ""} className="rounded-md border bg-background px-3 py-2 text-sm">
        <option value="">Alle Status</option>{statuses.map((value) => <option key={value} value={value}>{statusLabel[value]}</option>)}
      </select><button className="rounded-md border px-3 py-2 text-sm">Filtern</button>
    </form>
    <div className="mt-4 overflow-x-auto rounded-xl border bg-card">
      <table className="w-full min-w-[900px] text-left text-sm">
        <thead className="border-b bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground"><tr>{["Dateiname", "Rechnungsnummer", "Status", "Bearbeiter", "Freigabe", "Erstellt", "Löschen in"].map((title) => <th className="px-4 py-3 font-medium" key={title}>{title}</th>)}</tr></thead>
        <tbody className="divide-y">
          {invoices.map((invoice) => {
            const route = invoice.status === "DONE" ? `/app/invoices/${invoice.id}/result` : `/app/invoices/${invoice.id}/review`;
            return <tr key={invoice.id} className="hover:bg-muted/30">
              <td className="px-4 py-3"><Link href={route} className="font-medium hover:underline">{docName(invoice.originalFileKey)}</Link></td>
              <td className="px-4 py-3"><Link href={route} className="block">{invoiceNo(invoice.confirmedData ?? invoice.extractedData)}</Link></td>
              <td className="px-4 py-3"><Link href={route} className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${statusColor[invoice.status as keyof typeof statusColor] ?? "bg-muted text-foreground"}`}>{statusLabel[invoice.status as keyof typeof statusLabel] ?? invoice.status}</Link></td>
              <td className="px-4 py-3"><Link href={route} className="block">{invoice.confirmedBy ? userLabels.get(invoice.confirmedBy) ?? "—" : "—"}</Link></td>
              <td className="px-4 py-3"><Link href={route} className="block">{invoice.confirmedAt?.toLocaleDateString("de-DE") ?? "—"}</Link></td>
              <td className="px-4 py-3"><Link href={route} className="block">{invoice.createdAt.toLocaleDateString("de-DE")}</Link></td>
              <td className="px-4 py-3"><Link href={route} className="block">{invoice.status === "DONE" ? `${daysLeft(invoice.createdAt, retentionDays)} Tage` : "—"}</Link></td>
            </tr>;
          })}
          {!invoices.length && <tr><td colSpan={7} className="px-4 py-10 text-center text-muted-foreground">Keine Rechnungen gefunden.</td></tr>}
        </tbody>
      </table>
    </div>
    <div className="mt-4 flex items-center justify-between text-sm"><span className="text-muted-foreground">Seite {page} von {pageCount} · {total} Rechnungen</span><div className="flex gap-2">
      {page > 1 && <Link className="rounded border px-3 py-2" href={`/app/invoices?page=${page - 1}${status ? `&status=${status}` : ""}`}>Zurück</Link>}
      {page < pageCount && <Link className="rounded border px-3 py-2" href={`/app/invoices?page=${page + 1}${status ? `&status=${status}` : ""}`}>Weiter</Link>}
    </div></div>
  </main>;
}
