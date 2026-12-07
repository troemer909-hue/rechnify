import { TenantRole } from "@prisma/client";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getSession } from "@/lib/session";
import { PrinterSetup } from "@/components/printer-setup";

export default async function PrinterPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!session.activeTenantId) redirect("/app");

  const membership = await db.tenantMembership.findUnique({
    where: { userId_tenantId: { userId: session.userId, tenantId: session.activeTenantId } },
    select: { role: true },
  });
  if (!membership) redirect("/app");

  return (
    <main className="mx-auto max-w-5xl px-6 py-10">
      <p className="text-sm font-semibold text-muted-foreground">Einstellungen · Drucker</p>
      <h1 className="mt-2 text-3xl font-semibold tracking-tight">Drucker einrichten</h1>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        Richte den EInvoify-Drucker ein und reiche PDF-Rechnungen direkt aus Word, Chrome oder anderen Programmen ein.
      </p>
      <div className="mt-10">
        <PrinterSetup tenantId={session.activeTenantId} isAdmin={membership.role === TenantRole.ADMIN || membership.role === TenantRole.OWNER} />
      </div>
    </main>
  );
}
