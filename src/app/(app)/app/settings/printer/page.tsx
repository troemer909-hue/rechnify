import { TenantRole } from "@prisma/client";
import { notFound, redirect } from "next/navigation";
import { PrinterTokenManager } from "@/components/printer-token-manager";
import { requireRole, UnauthorizedError } from "@/lib/rbac";

export default async function PrinterSettingsPage() {
  let tenantId = "";
  try {
    ({ tenantId } = await requireRole(TenantRole.ADMIN));
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      if (error.message.includes("Mandanten")) redirect("/app/settings/tenant");
      notFound();
    }
    throw error;
  }
  return <main className="mx-auto max-w-5xl px-6 py-10">
    <p className="text-sm font-semibold text-muted-foreground">Einstellungen · Drucker</p>
    <h1 className="mt-2 text-3xl font-semibold tracking-tight">Drucker-Token</h1>
    <p className="mt-2 max-w-2xl text-sm text-muted-foreground">Verwalte die Zugangstoken für den EInvoify-Drucker. Tokens sind an den aktuellen Mandanten gebunden und werden nur einmal vollständig angezeigt.</p>
    <div className="mt-8"><PrinterTokenManager tenantId={tenantId} /></div>
  </main>;
}
