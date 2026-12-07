import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createReadStream, existsSync } from "node:fs";
import { dirname, join, normalize, sep } from "node:path";
import type { Readable } from "node:stream";

const UPLOAD_DIR = process.env.UPLOAD_DIR ?? "./uploads";

function resolvePath(key: string): string {
  // Strip leading slashes and collapse ".." to prevent path traversal
  const safe = normalize(key).split(sep).filter((p) => p !== "..").join(sep);
  return join(UPLOAD_DIR, safe);
}

export async function writeBuffer(key: string, buffer: Buffer | Uint8Array): Promise<void> {
  const filePath = resolvePath(key);
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, buffer);
}

export async function downloadBuffer(key: string): Promise<Buffer> {
  return readFile(resolvePath(key));
}

export function downloadStream(key: string): Readable {
  return createReadStream(resolvePath(key));
}

export function fileExists(key: string): boolean {
  return existsSync(resolvePath(key));
}

export async function deleteFile(key: string): Promise<void> {
  try {
    await rm(resolvePath(key), { force: true });
  } catch {
    // best effort
  }
}

export async function deleteFiles(keys: string[]): Promise<void> {
  await Promise.allSettled(keys.map(deleteFile));
}
