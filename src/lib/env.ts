import { z } from "zod";

const envSchema = z.object({
  // Database
  DATABASE_URL: z.string().url(),

  // Auth
  AUTH_SECRET: z.string().min(32),

  // S3-compatible storage
  S3_BUCKET: z.string().min(1),
  S3_ENDPOINT: z.string().url(),
  S3_REGION: z.string().default("auto"),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),

  // Anthropic / Claude
  ANTHROPIC_API_KEY: z.string().startsWith("sk-ant-"),
  ANTHROPIC_MODEL: z.string().default("claude-sonnet-4-5"),

  // Bizzify billing (validated when a billing action is requested)
  BIZZIFY_BASE_URL: z.string().url().optional(),
  BIZZIFY_APP_KEY: z.string().optional(),
  BIZZIFY_INBOUND_SECRET: z.string().optional(),

  // Resend
  RESEND_API_KEY: z.string().startsWith("re_"),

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
