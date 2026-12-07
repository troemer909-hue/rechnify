import { createReadStream } from "node:fs";
import { join, normalize, sep } from "node:path";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/session";
import { fileExists } from "@/lib/storage";

export const runtime = "nodejs";

const UPLOAD_DIR = process.env.UPLOAD_DIR ?? "./uploads";
const MIME: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xml: "application/xml",
};

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const session = await getSession();
  if (!session?.activeTenantId) {
    return NextResponse.json({ error: "Nicht angemeldet." }, { status: 401 });
  }

  const segments = (await params).path;
  // key structure: {tenantId}/{invoiceId}/{filename}
  if (segments.length < 3) {
    return NextResponse.json({ error: "Ungültiger Pfad." }, { status: 400 });
  }

  const tenantId = segments[0];
  const invoiceId = segments[1];
  const ext = segments[segments.length - 1].split(".").pop() ?? "";

  // Verify the invoice belongs to the user's active tenant
  if (tenantId !== session.activeTenantId) {
    return NextResponse.json({ error: "Kein Zugriff." }, { status: 403 });
  }
  const invoice = await db.invoice.findFirst({
    where: { id: invoiceId, tenantId, deletedAt: null, tenant: { memberships: { some: { userId: session.userId } } } },
    select: { id: true },
  });
  if (!invoice) {
    return NextResponse.json({ error: "Nicht gefunden." }, { status: 404 });
  }

  // Build safe file path
  const safe = normalize(segments.join("/")).split(sep).filter((p) => p !== "..").join(sep);
  const filePath = join(UPLOAD_DIR, safe);

  if (!fileExists(safe)) {
    return NextResponse.json({ error: "Datei nicht gefunden." }, { status: 404 });
  }

  const contentType = MIME[ext] ?? "application/octet-stream";
  const stream = createReadStream(filePath);

  return new Response(
    new ReadableStream({
      start(controller) {
        stream.on("data", (chunk) => controller.enqueue(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        stream.on("end", () => controller.close());
        stream.on("error", (err) => controller.error(err));
      },
      cancel() { stream.destroy(); },
    }),
    {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "private, no-store",
      },
    },
  );
}
