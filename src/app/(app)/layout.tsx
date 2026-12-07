import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { getSession } from "@/lib/session";
import { TenantSwitcher } from "@/components/tenant-switcher";
import { SignOutButton } from "@/components/sign-out-button";
import { ThemeToggle } from "@/components/theme-toggle";

export default async function ProtectedLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const session = await getSession();
  if (!session) redirect("/login");

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);

  const [memberships, user, tenant, storageAggregate] = await Promise.all([
    db.tenantMembership.findMany({
      where: { userId: session.userId },
      orderBy: { invitedAt: "asc" },
      select: { tenantId: true, tenant: { select: { name: true } } },
    }),
    db.user.findUnique({
      where: { id: session.userId },
      select: { email: true, name: true },
    }),
    session.activeTenantId
      ? db.tenant.findUnique({
          where: { id: session.activeTenantId },
          select: {
            retentionDays: true,
            subscription: { select: { status: true, currentPeriodEnd: true } },
            _count: {
              select: {
                invoices: {
                  where: { deletedAt: null, createdAt: { gte: monthStart } },
                },
              },
            },
          },
        })
      : Promise.resolve(null),
    session.activeTenantId
      ? db.invoice.aggregate({
          where: { tenantId: session.activeTenantId, deletedAt: null },
          _sum: { originalFileSizeBytes: true },
        })
      : Promise.resolve(null),
  ]);

  const displayName = user?.name ?? user?.email?.split("@")[0] ?? "Benutzer";
  const initials = displayName
    .split(" ")
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() ?? "")
    .join("");

  const activeSubscription =
    (tenant?.subscription?.status === "active" &&
      (!tenant.subscription.currentPeriodEnd || tenant.subscription.currentPeriodEnd > now)) ||
    (tenant?.subscription?.status === "canceled" &&
      !!tenant.subscription.currentPeriodEnd &&
      tenant.subscription.currentPeriodEnd > now);

  const invoiceLimit = activeSubscription ? 100 : 3;
  const invoiceUsed = tenant?._count?.invoices ?? 0;
  const usagePercent = Math.min(100, Math.round((invoiceUsed / invoiceLimit) * 100));

  const storageLimitMb = activeSubscription
    ? env.SUBSCRIPTION_STORAGE_LIMIT_MB
    : env.FREE_STORAGE_LIMIT_MB;
  const storageUsedBytes = storageAggregate?._sum?.originalFileSizeBytes ?? 0;
  const storageUsedMb = storageUsedBytes / (1024 * 1024);
  const storagePercent = Math.min(100, Math.round((storageUsedMb / storageLimitMb) * 100));
  function formatMb(mb: number): string {
    if (mb >= 1024) return `${(mb / 1024).toFixed(1).replace(/\.0$/, "")} GB`;
    return `${mb < 1 ? "<1" : Math.round(mb)} MB`;
  }

  return (
    <div className="min-h-screen md:grid md:grid-cols-[260px_minmax(0,1fr)]">
      {/* Sidebar */}
      <aside className="flex flex-col border-b bg-sidebar md:min-h-screen md:border-b-0 md:border-r md:border-sidebar-border">
        {/* Logo */}
        <div className="flex items-center justify-center px-6 py-6">
          <Link href="/app">
            <Image
              src="/logo.webp"
              alt="EInvoify"
              width={180}
              height={50}
              priority
              className="h-10 w-auto dark:hidden"
            />
            <Image
              src="/logo-white.webp"
              alt="EInvoify"
              width={180}
              height={50}
              priority
              className="hidden h-10 w-auto dark:block"
            />
          </Link>
        </div>

        {/* Tenant switcher */}
        {memberships.length >= 2 && (
          <div className="px-4">
            <TenantSwitcher
              tenants={memberships.map(({ tenantId, tenant }) => ({ tenantId, name: tenant.name }))}
              activeTenantId={session.activeTenantId}
            />
          </div>
        )}

        {/* Nav */}
        <nav className="mt-4 flex-1 space-y-0.5 px-3">
          <NavItem href="/app" icon={<IconGrid />}>Übersicht</NavItem>
          <NavItem href="/app/invoices" icon={<IconDocument />}>Rechnungsverlauf</NavItem>
          <NavItem href="/app/invoices/new" icon={<IconUpload />}>Rechnung hochladen</NavItem>
          <NavItem href="/app/settings/tenant" icon={<IconBuilding />}>Mandant & Stammdaten</NavItem>
          <NavItem href="/app/settings/printer" icon={<IconPrinter />}>Drucker-Tokens</NavItem>
          <NavItem href="/app/settings/members" icon={<IconUsers />}>Mitglieder</NavItem>
        </nav>

        {/* Quota bar */}
        {tenant && (
          <div className="mx-3 mb-3 rounded-xl border border-sidebar-border bg-sidebar-accent/40 px-4 py-3 space-y-3">
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-medium text-sidebar-foreground">Rechnungen diesen Monat</span>
                <span className="text-xs tabular-nums text-muted-foreground">{invoiceUsed}/{invoiceLimit}</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-sidebar-border">
                <div
                  className={`h-full rounded-full transition-all ${usagePercent >= 100 ? "bg-destructive" : "bg-primary"}`}
                  style={{ width: `${usagePercent}%` }}
                />
              </div>
            </div>
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-medium text-sidebar-foreground">Speicher</span>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {formatMb(storageUsedMb)}/{formatMb(storageLimitMb)}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-sidebar-border">
                <div
                  className={`h-full rounded-full transition-all ${storagePercent >= 100 ? "bg-destructive" : storagePercent >= 80 ? "bg-amber-500" : "bg-primary"}`}
                  style={{ width: `${storagePercent}%` }}
                />
              </div>
            </div>
            {!activeSubscription && (
              <p className="text-[11px] text-muted-foreground">
                <Link href="/app/settings/tenant" className="text-primary hover:underline">Upgrade</Link>{" "}
                für bis zu 100 Rechnungen/Monat
              </p>
            )}
          </div>
        )}

        {/* User card */}
        <div className="border-t border-sidebar-border p-3">
          <div className="flex items-center gap-3 rounded-xl px-2 py-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
              {initials}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold leading-tight text-sidebar-foreground">
                {displayName}
              </p>
              {user?.email && (
                <p className="truncate text-xs leading-tight text-muted-foreground mt-0.5">
                  {user.email}
                </p>
              )}
            </div>
            <ThemeToggle />
            <SignOutButton />
          </div>
        </div>
      </aside>

      {/* Main content */}
      <div className="bg-background">{children}</div>
    </div>
  );
}

function NavItem({
  href,
  icon,
  children,
}: {
  href: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
    >
      <span className="shrink-0 opacity-60">{icon}</span>
      {children}
    </Link>
  );
}

function IconGrid() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="1" y="1" width="6" height="6" rx="1" /><rect x="9" y="1" width="6" height="6" rx="1" />
      <rect x="1" y="9" width="6" height="6" rx="1" /><rect x="9" y="9" width="6" height="6" rx="1" />
    </svg>
  );
}
function IconDocument() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 1H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V6L9 1z" />
      <polyline points="9 1 9 6 14 6" /><line x1="5" y1="9" x2="11" y2="9" /><line x1="5" y1="12" x2="11" y2="12" />
    </svg>
  );
}
function IconUpload() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 10v3a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-3" />
      <polyline points="11 5 8 2 5 5" /><line x1="8" y1="2" x2="8" y2="10" />
    </svg>
  );
}
function IconBuilding() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 14V5l5-3 5 3v9H2z" /><line x1="2" y1="14" x2="14" y2="14" /><rect x="6" y="8" width="4" height="6" />
    </svg>
  );
}
function IconUsers() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="6" cy="5" r="2.5" />
      <path d="M1 14v-1a4 4 0 0 1 4-4h2a4 4 0 0 1 4 4v1" />
      <path d="M11 2.5a2.5 2.5 0 0 1 0 5" /><path d="M15 14v-1a4 4 0 0 0-3-3.87" />
    </svg>
  );
}
function IconPrinter() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 4V1h8v3" /><rect x="1" y="4" width="14" height="7" rx="1" />
      <path d="M4 11v4h8v-4" /><line x1="4" y1="13" x2="12" y2="13" /><circle cx="12" cy="7.5" r="0.75" fill="currentColor" stroke="none" />
    </svg>
  );
}
