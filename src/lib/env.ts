import { z } from "zod";

const envSchema = z.object({
  // Database
  DATABASE_URL: z.string().url(),

  // Auth
  AUTH_SECRET: z.string().min(32),

  // Local filesystem storage (optional — defaults to ./uploads)
  UPLOAD_DIR: z.string().optional(),
  // Storage quota in MB (per tenant, across all non-deleted invoices)
  FREE_STORAGE_LIMIT_MB: z.coerce.number().positive().default(500),
  SUBSCRIPTION_STORAGE_LIMIT_MB: z.coerce.number().positive().default(10240),

  // Anthropic / Claude
  ANTHROPIC_API_KEY: z.string().startsWith("sk-ant-"),
  ANTHROPIC_MODEL: z.string().default("claude-sonnet-4-5"),

  // Bizzify billing (validated when a billing action is requested)
  BIZZIFY_BASE_URL: z.string().url().optional(),
  BIZZIFY_APP_KEY: z.string().optional(),
  BIZZIFY_INBOUND_SECRET: z.string().optional(),

  // Resend (optional — email features disabled when not set)
  RESEND_API_KEY: z.string().min(1).optional(),

  // App
  NEXT_PUBLIC_APP_URL: z.string().url().optional(),
});

type Env = z.infer<typeof envSchema>;

function validateEnv(): Env {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    console.error("Invalid environment variables:");
    console.error(result.error.flatten().fieldErrors);
    throw new Error("Invalid environment variables — check .env.example");
  }
  return result.data;
}

// Validate once at import time (server-side only).
// Set SKIP_ENV_VALIDATION=1 to bypass during CI builds without real secrets.
export const env =
  process.env.SKIP_ENV_VALIDATION === "1"
    ? (process.env as unknown as Env)
    : validateEnv();
