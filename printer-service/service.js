"use strict";

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const ipp = require("ipp");
const notifier = require("node-notifier");

const PRINTER_PATH = "/printers/einvoify";
const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;
const PRINTER_URI = (port) => `ipp://localhost:${port}${PRINTER_PATH}`;
const RETRY_DELAYS_MS = [1000, 5000];

function appDataRoot() {
  return process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
}

const appRoot = path.join(appDataRoot(), "EInvoify");
const configPath = process.env.EINVOIFY_CONFIG_PATH || path.join(appRoot, "config.json");
const spoolPath = path.join(appRoot, "spool");
const jobDirectory = path.join(spoolPath, "jobs");
const statePath = path.join(spoolPath, "state.json");

function notify(title, message) {
  try { notifier.notify({ title, message, sound: false, timeout: 5 }); }
  catch (error) { console.error("Windows notification failed", error); }
}

function validConfig(value) {
  return value && typeof value === "object"
    && typeof value.apiUrl === "string" && /^https:\/\//i.test(value.apiUrl)
    && typeof value.deviceToken === "string" && /^einv_[a-f0-9]{64}$/i.test(value.deviceToken)
    && typeof value.tenantId === "string" && value.tenantId.trim().length > 0;
}

async function readJson(file, fallback) {
  try { return JSON.parse(await fsp.readFile(file, "utf8")); }
  catch (error) { if (error.code === "ENOENT") return fallback; throw error; }
}

async function atomicJson(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  await fsp.writeFile(temporary, JSON.stringify(value, null, 2), { mode: 0o600 });
  await fsp.rename(temporary, file);
}

function readUInt16(buffer, offset) {
  if (offset + 2 > buffer.length) throw new Error("Truncated IPP attribute block.");
  return buffer.readUInt16BE(offset);
}

function skipCollection(buffer, offset) {
  while (offset < buffer.length && buffer[offset] !== 0x37) {
    if (buffer[offset++] !== 0x4a) throw new Error("Invalid IPP collection member.");
    const memberTagNameLength = readUInt16(buffer, offset); offset += 2 + memberTagNameLength;
    const memberNameValueLength = readUInt16(buffer, offset); offset += 2 + memberNameValueLength;
    const valueTag = buffer[offset++];
    const valueNameLength = readUInt16(buffer, offset); offset += 2 + valueNameLength;
    const valueLength = readUInt16(buffer, offset); offset += 2 + valueLength;
    if (offset > buffer.length) throw new Error("Truncated IPP collection.");
    if (valueTag === 0x34) offset = skipCollection(buffer, offset);
  }
  if (offset >= buffer.length) throw new Error("Unterminated IPP collection.");
  const endNameLength = readUInt16(buffer, offset + 1);
  const endValueLength = readUInt16(buffer, offset + 3 + endNameLength);
  return offset + 5 + endNameLength + endValueLength;
}

function findDocumentOffset(buffer) {
  if (buffer.length < 9) throw new Error("IPP request is incomplete.");
  let offset = 8;
  while (offset < buffer.length) {
    const groupTag = buffer[offset++];
    if (groupTag === 0x03) return offset;
    if (groupTag < 0x01 || groupTag > 0x0f) throw new Error("Invalid IPP attribute group.");
    while (offset < buffer.length && buffer[offset] >= 0x10) {
      let valueTag = buffer[offset++];
      if (valueTag === 0x7f) {
        if (offset + 4 > buffer.length) throw new Error("Truncated extended IPP value tag.");
        valueTag = buffer.readUInt32BE(offset); offset += 4;
      }
      const nameLength = readUInt16(buffer, offset); offset += 2 + nameLength;
      const valueLength = readUInt16(buffer, offset); offset += 2 + valueLength;
      if (offset > buffer.length) throw new Error("Truncated IPP attribute value.");
      if (valueTag === 0x34) offset = skipCollection(buffer, offset);
    }
  }
  throw new Error("IPP end-of-attributes marker is missing.");
}

function group(request, name) {
  const value = request[name];
  return Array.isArray(value) ? value[0] || {} : value || {};
}

function textValue(value) {
  if (Array.isArray(value)) return textValue(value[0]);
  return typeof value === "string" ? value : "";
}

function intValue(value) {
  if (Array.isArray(value)) return intValue(value[0]);
  return Number.isInteger(value) ? value : Number.parseInt(value, 10);
}

function ippReply(response, request, statusCode, job, config, queuedJobCount = 0) {
  const message = {
    version: request.version || "2.0",
    id: request.id,
    statusCode,
    "operation-attributes-tag": {
      "attributes-charset": "utf-8",
      "attributes-natural-language": "en-us",
    },
  };
  if (job) {
    message["job-attributes-tag"] = {
      "job-id": job.id,
      "job-uri": `${PRINTER_URI(config.port)}/jobs/${job.id}`,
      "job-state": job.ippState,
      "job-state-reasons": "none",
      "job-state-message": job.message || job.status,
    };
  }
  if (statusCode === "successful-ok" && request.operation === "Get-Printer-Attributes") {
    message["printer-attributes-tag"] = {
      "printer-name": "EInvoify Rechnung einreichen",
      "printer-info": "Sendet Rechnungen an EInvoify",
      "printer-location": "Dieser Computer",
      "printer-state": queuedJobCount > 0 ? "processing" : "idle",
      "printer-state-reasons": "none",
      "printer-is-accepting-jobs": true,
      "queued-job-count": queuedJobCount,
      "uri-authentication-supported": "none",
      "uri-security-supported": "none",
      "printer-uri-supported": PRINTER_URI(config.port),
      "document-format-default": "application/pdf",
      "document-format-supported": ["application/pdf"],
      "operations-supported": ["Print-Job", "Validate-Job", "Create-Job", "Send-Document", "Cancel-Job", "Get-Job-Attributes", "Get-Printer-Attributes"],
      "charset-configured": "utf-8",
      "charset-supported": "utf-8",
      "natural-language-configured": "en-us",
      "generated-natural-language-supported": "en-us",
      "ipp-versions-supported": ["1.1", "2.0"],
      "media-supported": "iso_a4_210x297mm",
      "multiple-document-jobs-supported": false,
    };
  }
  const body = ipp.serialize(message);
  response.writeHead(200, { "Content-Type": "application/ipp", "Content-Length": body.length, "Cache-Control": "no-store" });
  response.end(body);
}

function readRequestBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_DOCUMENT_BYTES + 1024 * 1024) {
        chunks.length = 0;
        request.tooLarge = true;
        return;
      }
      if (!request.tooLarge) chunks.push(chunk);
    });
    request.on("end", () => request.tooLarge
      ? reject(Object.assign(new Error("Druckjob ist größer als 25 MB."), { status: 413 }))
      : resolve(Buffer.concat(chunks)));
    request.on("error", reject);
  });
}

function formatFrom(request) {
  const value = group(request, "operation-attributes-tag")["document-format"]
    ?? group(request, "job-attributes-tag")["document-format"];
  return textValue(value) || "application/octet-stream";
}

function jobNameFrom(request) {
  const value = group(request, "operation-attributes-tag")["job-name"]
    ?? group(request, "job-attributes-tag")["job-name"];
  return textValue(value).slice(0, 200) || "Druckjob";
}

function createIppServer(config, spool) {
  const jobs = spool.jobs;
  let processing = false;

  function updateJob(job, status, message) {
    job.status = status;
    job.message = message;
    job.ippState = status === "processing" ? "processing" : status === "completed" ? "completed" : status === "failed" || status === "canceled" ? "aborted" : "pending";
    return atomicJson(path.join(jobDirectory, `${job.id}.json`), job);
  }

  async function allocateJob(name) {
    const state = await readJson(statePath, { nextJobId: 1 });
    const id = Math.max(1, Number(state.nextJobId) || 1);
    await atomicJson(statePath, { nextJobId: id + 1 });
    const job = { id, name, status: "waiting-document", ippState: "pending", message: "Wartet auf Dokument", tries: 0, createdAt: new Date().toISOString(), filePath: null, documentFormat: null };
    jobs.set(id, job);
    await atomicJson(path.join(jobDirectory, `${id}.json`), job);
    return job;
  }

  async function enqueueDocument(job, document, documentFormat) {
    if (!document.length) throw Object.assign(new Error("Der Druckjob enthält kein Dokument."), { status: 400 });
    if (document.length > MAX_DOCUMENT_BYTES) throw Object.assign(new Error("Druckjob ist größer als 25 MB."), { status: 413 });
    if (documentFormat !== "application/pdf") {
      throw Object.assign(new Error(`Nicht unterstütztes Druckformat: ${documentFormat}`), { status: 415 });
    }
    const extension = "pdf";
    const filePath = path.join(jobDirectory, `${job.id}.${extension}`);
    await fsp.writeFile(filePath, document, { flag: "wx" });
    job.filePath = filePath;
    job.documentFormat = documentFormat;
    await updateJob(job, "queued", "Wartet auf Upload");
    void drainQueue().catch((error) => console.error("Druckwarteschlange konnte nicht verarbeitet werden", error));
  }

  function responseStatus(error) {
    if (error.status === 413) return "client-error-request-entity-too-large";
    if (error.status === 415) return "client-error-document-format-not-supported";
    if (error.status === 404) return "client-error-not-found";
    return "client-error-bad-request";
  }

  async function onRequest(request, response) {
    const queuedJobCount = () => [...jobs.values()].filter((item) => ["waiting-document", "queued", "processing"].includes(item.status)).length;
    if (request.method !== "POST" || request.url !== PRINTER_PATH) {
      response.writeHead(404, { "Content-Type": "text/plain" });
      response.end("IPP printer endpoint not found.");
      return;
    }
    if (!String(request.headers["content-type"] || "").toLowerCase().startsWith("application/ipp")) {
      response.writeHead(415, { "Content-Type": "text/plain" });
      response.end("Expected application/ipp.");
      return;
    }
    try {
      const raw = await readRequestBody(request);
      const offset = findDocumentOffset(raw);
      const ippRequest = ipp.parse(raw.subarray(0, offset));
      const operation = ippRequest.operation;
      const operationAttrs = group(ippRequest, "operation-attributes-tag");
      const jobAttrs = group(ippRequest, "job-attributes-tag");
      let job;
      if (operation === "Get-Printer-Attributes" || operation === "Validate-Job") {
        ippReply(response, ippRequest, "successful-ok", null, config, queuedJobCount());
        return;
      }
      if (operation === "Create-Job") {
        job = await allocateJob(jobNameFrom(ippRequest));
        ippReply(response, ippRequest, "successful-ok", job, config, queuedJobCount());
        return;
      }
      if (operation === "Print-Job") {
        job = await allocateJob(jobNameFrom(ippRequest));
        try {
          await enqueueDocument(job, raw.subarray(offset), formatFrom(ippRequest));
        } catch (error) {
          await updateJob(job, "failed", error.message || "Druckjob konnte nicht angenommen werden.");
          throw error;
        }
        ippReply(response, ippRequest, "successful-ok", job, config, queuedJobCount());
        return;
      }
      if (operation === "Send-Document") {
        const jobId = intValue(operationAttrs["job-id"] ?? jobAttrs["job-id"]);
        job = jobs.get(jobId);
        if (!job || job.status !== "waiting-document") {
          ippReply(response, ippRequest, "client-error-not-found", null, config, queuedJobCount());
          return;
        }
        try {
          await enqueueDocument(job, raw.subarray(offset), formatFrom(ippRequest));
        } catch (error) {
          await updateJob(job, "failed", error.message || "Druckjob konnte nicht angenommen werden.");
          throw error;
        }
        ippReply(response, ippRequest, "successful-ok", job, config, queuedJobCount());
        return;
      }
      if (operation === "Get-Job-Attributes" || operation === "Cancel-Job") {
        const jobId = intValue(operationAttrs["job-id"] ?? jobAttrs["job-id"]);
        job = jobs.get(jobId);
        if (!job) {
          ippReply(response, ippRequest, "client-error-not-found", null, config, queuedJobCount());
          return;
        }
        if (operation === "Cancel-Job" && ["waiting-document", "queued"].includes(job.status)) {
          if (job.filePath) await fsp.rm(job.filePath, { force: true });
          await updateJob(job, "canceled", "Vom Drucker abgebrochen");
        }
        ippReply(response, ippRequest, "successful-ok", job, config, queuedJobCount());
        return;
      }
      ippReply(response, ippRequest, "server-error-operation-not-supported", null, config);
    } catch (error) {
      console.error("IPP request failed", error);
      notify("EInvoify: Druckjob fehlgeschlagen", error.message || "Der Druckjob konnte nicht angenommen werden.");
      if (!response.headersSent) {
        response.writeHead(error.status || 400, { "Content-Type": "text/plain" });
        response.end(error.message || "Invalid IPP request.");
      } else response.destroy(error);
    }
  }

  function isTransient(error) {
    if (error.status) return error.status === 408 || error.status === 429 || error.status >= 500;
    if (error.name === "AbortError" || error instanceof TypeError) return true;
    const code = error.code || error.cause?.code;
    return ["ECONNRESET", "ETIMEDOUT", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET"].includes(code);
  }

  async function upload(job) {
    const form = new FormData();
    form.set("tenantId", config.tenantId);
    form.set("type", "new");
    form.set("file", new Blob([await fsp.readFile(job.filePath)], { type: "application/pdf" }), `${job.name.replace(/[\\/:*?"<>|]/g, "_")}.pdf`);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 60_000);
    let response;
    try {
      response = await fetch(new URL("/api/upload", config.apiUrl), {
        method: "POST",
        headers: { Authorization: `Bearer ${config.deviceToken}` },
        body: form,
        signal: controller.signal,
      });
    } finally { clearTimeout(timeout); }
    const result = await response.json().catch(() => ({}));
    if (!response.ok || typeof result.invoiceId !== "string") {
      throw Object.assign(new Error(result.error || `Upload fehlgeschlagen (HTTP ${response.status}).`), { status: response.status });
    }
    return result.invoiceId;
  }

  async function drainQueue() {
    if (processing) return;
    processing = true;
    try {
      const queued = [...jobs.values()].filter((job) => job.status === "queued").sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      for (const job of queued) {
        while (job.status === "queued" && job.tries < 3) {
          job.tries += 1;
          await updateJob(job, "processing", `Upload-Versuch ${job.tries} von 3`);
          try {
            const invoiceId = await upload(job);
            job.invoiceId = invoiceId || null;
            await updateJob(job, "completed", "Rechnung wurde eingereicht");
            await fsp.rm(job.filePath, { force: true });
            job.filePath = null;
            await atomicJson(path.join(jobDirectory, `${job.id}.json`), job);
            notify("EInvoify", "Rechnung wurde eingereicht.");
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (job.tries < 3 && isTransient(error)) {
              await updateJob(job, "queued", `Vorübergehender Fehler: ${message}`);
              await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[job.tries - 1] || 5000));
            } else {
              await updateJob(job, "failed", message);
              await fsp.rm(job.filePath, { force: true });
              job.filePath = null;
              await atomicJson(path.join(jobDirectory, `${job.id}.json`), job);
              notify("EInvoify: Upload fehlgeschlagen", message);
            }
          }
        }
      }
    } finally { processing = false; }
  }

  const server = http.createServer((request, response) => { void onRequest(request, response); });
  return { server, jobs, drainQueue, config };
}

async function loadSpool() {
  await fsp.mkdir(jobDirectory, { recursive: true });
  const jobs = new Map();
  for (const name of await fsp.readdir(jobDirectory)) {
    if (!name.endsWith(".json")) continue;
    try {
      const job = JSON.parse(await fsp.readFile(path.join(jobDirectory, name), "utf8"));
      if (job.status === "processing") {
        job.status = "queued";
        job.message = "Upload wird nach Dienstneustart fortgesetzt";
      }
      if (job.status === "queued" && (!job.filePath || !fs.existsSync(job.filePath))) {
        job.status = "failed";
        job.message = "Druckdatei aus der lokalen Warteschlange fehlt";
      }
      jobs.set(job.id, job);
      await atomicJson(path.join(jobDirectory, name), job);
    } catch (error) { console.error(`Queue-Metadaten ${name} konnten nicht geladen werden`, error); }
  }
  return { jobs };
}

async function main() {
  const config = await readJson(configPath, null);
  if (!validConfig(config)) throw new Error(`Ungültige oder fehlende Konfiguration: ${configPath}. Siehe config.example.json.`);
  config.apiUrl = config.apiUrl.replace(/\/+$/, "");
  config.port = Number.isInteger(config.port) && config.port > 0 && config.port < 65536 ? config.port : 63100;
  const spool = await loadSpool();
  const service = createIppServer(config, spool);
  service.server.listen(config.port, "127.0.0.1", () => {
    console.info(`EInvoify IPP service listening at http://localhost:${config.port}${PRINTER_PATH}`);
    void service.drainQueue().catch((error) => console.error("Druckwarteschlange konnte nicht fortgesetzt werden", error));
  });
  const stop = () => service.server.close(() => process.exit(0));
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

if (require.main === module) {
  main().catch((error) => {
    console.error("EInvoify printer service could not start", error);
    notify("EInvoify-Druckerdienst konnte nicht starten", error.message || String(error));
    process.exitCode = 1;
  });
}

module.exports = { findDocumentOffset, createIppServer, loadSpool };
