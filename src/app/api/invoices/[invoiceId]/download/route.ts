import { createReadStream } from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { ZipArchive } from "archiver";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getSession } from "@/lib/session";
import { STORAGE_PATH } from "@/lib/storage";

export const runtime = "nodejs";

function invoiceNumber(value: unknown): string {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const number = (value as Record<string, unknown>).invoiceNumber;
    if (typeof number === "string" && number.trim()) return number.trim().replace(/[\r\n\"\/\\]/g, "_");
  }
  return "rechnung";
}

function localPath(key: string): string {
  const safe = path.normalize(key).replace(/^(\.\.[/\\])+/, "");
  return path.join(STORAGE_PATH, safe);
}

export async function GET(request: Request, { params }: { params: Promise<{ invoiceId: string }> }) {
  const session = await getSession();
  if (!session?.activeTenantId) return NextResponse.json({ error: "Nicht angemeldet." }, { status: 401 });
  const { invoiceId } = await params;
  const url = new URL(request.url);
  const file = url.searchParams.get("file");
  if (file !== "zugferd" && file !== "report" && file !== "both" && file !== "original") {
    return NextResponse.json({ error: "Unbekannte Datei." }, { status: 400 });
  }

  const invoice = await db.invoice.findFirst({
    where: { id: invoiceId, tenantId: session.activeTenantId, tenant: { memberships: { some: { userId: session.userId } } } },
    select: { deletedAt: true, status: true, originalFileKey: true, originalFileType: true, zugferdFileKey: true, reportFileKey: true, confirmedData: true, downloadedAt: true },
  });
  if (!invoice) return NextResponse.json({ error: "Rechnung nicht gefunden." }, { status: 404 });
  if (invoice.deletedAt) return NextResponse.json({ error: "Diese Rechnung wurde automatisch gelöscht." }, { status: 410 });

  if (file === "original") {
    const contentType = invoice.originalFileType === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const fileStream = createReadStream(localPath(invoice.originalFileKey));
    return new Response(ReadableStreamFromNode(fileStream), {
      headers: { "Content-Type": contentType, "Cache-Control": "private, no-store" },
    });
  }

  if (invoice.status !== "DONE") return NextResponse.json({ error: "Die Dateien stehen noch nicht zum Download bereit." }, { status: 409 });
  const number = invoiceNumber(invoice.confirmedData);
  const selected = file === "both"
    ? [{ key: invoice.zugferdFileKey, name: `rechnung-${number}.pdf` }, { key: invoice.reportFileKey, name: `pruefbericht-${number}.pdf` }]
    : [{ key: file === "zugferd" ? invoice.zugferdFileKey : invoice.reportFileKey, name: `${file === "zugferd" ? "rechnung" : "pruefbericht"}-${number}.pdf` }];
  if (selected.some((item) => !item.key)) return NextResponse.json({ error: "Die angeforderte Datei wurde nicht gefunden." }, { status: 404 });

  await db.invoice.updateMany({ where: { id: invoiceId, tenantId: session.activeTenantId, downloadedAt: null }, data: { downloadedAt: new Date() } });

  if (file !== "both") {
    const item = selected[0];
    const filePath = localPath(item.key!);
    const filename = encodeURIComponent(item.name);
    const fileStream = createReadStream(filePath);
    const response = new Response(ReadableStreamFromNode(fileStream), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename*=UTF-8''${filename}`,
        "Cache-Control": "private, no-store",
      },
    });
    return response;
  }

  const archive = new ZipArchive({ zlib: { level: 6 } });
  const output = new PassThrough();
  archive.on("error", (error) => output.destroy(error));
  archive.pipe(output);
  try {
    for (const item of selected) {
      archive.file(localPath(item.key!), { name: item.name });
    }
    void archive.finalize().catch((error: Error) => output.destroy(error));
  } catch (error) {
    archive.destroy(error as Error);
    return NextResponse.json({ error: "Das ZIP-Archiv konnte nicht erstellt werden." }, { status: 502 });
  }
  return new Response(ReadableStreamFromNode(output), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="rechnung-${number}.zip"`,
      "Cache-Control": "private, no-store",
    },
  });
}

function ReadableStreamFromNode(stream: NodeJS.ReadableStream): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      stream.on("data", (chunk: Buffer | string) => controller.enqueue(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      stream.on("end", () => controller.close());
      stream.on("error", (error) => controller.error(error));
    },
    cancel() { (stream as PassThrough).destroy(); },
  });
}
