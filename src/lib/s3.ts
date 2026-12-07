// Storage is now handled via local filesystem (src/lib/storage.ts).
// This file is kept as a re-export shim so older imports continue to compile
// while they are migrated.
export { downloadBuffer, writeBuffer, deleteFile } from "@/lib/storage";

// Stub values — no longer used but referenced in some job files pending cleanup.
export const s3 = null as unknown as never;
export const S3_BUCKET = "";
