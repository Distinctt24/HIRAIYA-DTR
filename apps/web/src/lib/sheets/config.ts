import { z } from "zod";
import { API_ERROR_CODES } from "@hiraiya/core";
import { SheetsDataError } from "./errors";

export type WriterCoordinationMode =
  | "single_instance"
  | "upstash_redis"
  | "upstash_pc_writer";

export const GoogleSheetsEnvSchema = z.object({
  GOOGLE_SHEETS_SPREADSHEET_ID: z.string().min(10, "GOOGLE_SHEETS_SPREADSHEET_ID is required"),
  GOOGLE_SERVICE_ACCOUNT_EMAIL: z
    .string()
    .email("GOOGLE_SERVICE_ACCOUNT_EMAIL must be a valid service account email"),
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: z
    .string()
    .min(32, "GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY is required"),
  GOOGLE_SHEETS_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(10000),
  GOOGLE_SHEETS_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(3),
  WRITER_COORDINATION_MODE: z
    .enum(["single_instance", "upstash_redis", "upstash_pc_writer"])
    .default("single_instance"),
  SINGLE_INSTANCE_WRITER_MODE: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  SHEETS_CACHE_TTL_MS: z.coerce.number().int().min(0).max(30000).optional(),
  UPSTASH_REDIS_REST_URL: z.string().trim().optional(),
  UPSTASH_REDIS_REST_TOKEN: z.string().trim().optional(),
  REDIS_KEY_NAMESPACE: z.string().trim().optional(),
  WRITE_COMMAND_SIGNING_SECRET: z.string().trim().optional(),
  SESSION_SECRET: z.string().trim().optional(),
  BOT_API_SHARED_SECRET: z.string().trim().optional(),
  DISTRIBUTED_WRITES_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  HIRAIYA_ENVIRONMENT: z.string().trim().optional(),
  HIRAIYA_OFFICIAL_PRODUCTION_REPORTING: z.string().trim().optional(),
});

export interface GoogleSheetsConfig {
  readonly spreadsheetId: string;
  readonly serviceAccountEmail: string;
  readonly privateKey: string;
  readonly timeoutMs: number;
  readonly maxRetries: number;
  readonly coordinationMode: WriterCoordinationMode;
  readonly singleInstanceWriterMode: boolean;
  readonly distributedWritesEnabled: boolean;
  readonly cacheTtlMs: number;
  readonly writeCommandSigningSecret: string | null;
  readonly upstashRedis: {
    readonly restUrl: string;
    readonly restToken: string;
    readonly namespace: string;
  } | null;
}

const SAFE_NAMESPACE_REGEX = /^[a-zA-Z0-9_-]{2,32}$/;

/**
 * Parses and validates server-side Google Sheets and writer-coordination config.
 *
 * - `single_instance` (default): requires `SINGLE_INSTANCE_WRITER_MODE=true`.
 * - `upstash_redis` (Vercel serverless): requires `SINGLE_INSTANCE_WRITER_MODE=false`,
 *   valid HTTPS `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, safe namespace,
 *   and disables cross-request in-memory TTL caching (`cacheTtlMs = 0`).
 * - Never silently falls back from `upstash_redis` to in-memory coordination.
 */
export function parseGoogleSheetsConfig(
  env: Record<string, string | undefined> = process.env,
): GoogleSheetsConfig {
  const parsed = GoogleSheetsEnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
      message: "Google Sheets server configuration is incomplete or invalid.",
      statusCode: 500,
      details: { issues: parsed.error.issues.map((i) => i.path.join(".")) },
    });
  }

  const mode = parsed.data.WRITER_COORDINATION_MODE;

  if (mode === "single_instance") {
    if (!parsed.data.SINGLE_INSTANCE_WRITER_MODE) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message:
          "Unsupported multi-instance writer configuration: MVP in-process write locking requires SINGLE_INSTANCE_WRITER_MODE=true or WRITER_COORDINATION_MODE=upstash_redis.",
        statusCode: 500,
      });
    }

    return {
      spreadsheetId: parsed.data.GOOGLE_SHEETS_SPREADSHEET_ID,
      serviceAccountEmail: parsed.data.GOOGLE_SERVICE_ACCOUNT_EMAIL,
      privateKey: parsed.data.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY.replace(/\\n/g, "\n"),
      timeoutMs: parsed.data.GOOGLE_SHEETS_TIMEOUT_MS,
      maxRetries: parsed.data.GOOGLE_SHEETS_MAX_RETRIES,
      coordinationMode: "single_instance",
      singleInstanceWriterMode: true,
      distributedWritesEnabled: true,
      cacheTtlMs: parsed.data.SHEETS_CACHE_TTL_MS ?? 5000,
      writeCommandSigningSecret: null,
      upstashRedis: null,
    };
  }

  // Distributed serverless modes (`upstash_redis` and `upstash_pc_writer`)
  if (parsed.data.SINGLE_INSTANCE_WRITER_MODE) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
      message:
        `Invalid coordination configuration: WRITER_COORDINATION_MODE=${mode} requires SINGLE_INSTANCE_WRITER_MODE=false.`,
      statusCode: 500,
    });
  }

  const restUrl = parsed.data.UPSTASH_REDIS_REST_URL ?? "";
  const restToken = parsed.data.UPSTASH_REDIS_REST_TOKEN ?? "";
  if (!restUrl.startsWith("https://") || restToken.length < 16) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
      message:
        "Distributed coordination requires valid HTTPS UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN.",
      statusCode: 500,
      details: { issues: ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN"] },
    });
  }

  const namespace =
    parsed.data.REDIS_KEY_NAMESPACE ||
    parsed.data.HIRAIYA_ENVIRONMENT ||
    "development";
  if (!SAFE_NAMESPACE_REGEX.test(namespace)) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
      message: "REDIS_KEY_NAMESPACE must be 2–32 alphanumeric, dash, or underscore characters.",
      statusCode: 500,
      details: { issues: ["REDIS_KEY_NAMESPACE"] },
    });
  }

  // Staging / Preview isolation: non-production environments cannot use the production Redis namespace,
  // and non-production namespaces cannot enable official production reporting.
  const hiraEnv = parsed.data.HIRAIYA_ENVIRONMENT?.trim() || "development";
  if (namespace === "production" && hiraEnv !== "production") {
    throw new SheetsDataError({
      code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
      message:
        "Environment isolation violation: REDIS_KEY_NAMESPACE=production requires HIRAIYA_ENVIRONMENT=production.",
      statusCode: 500,
      details: { issues: ["REDIS_KEY_NAMESPACE", "HIRAIYA_ENVIRONMENT"] },
    });
  }
  if (
    namespace !== "production" &&
    parsed.data.HIRAIYA_OFFICIAL_PRODUCTION_REPORTING === "APPROVED"
  ) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
      message:
        "Environment isolation violation: official production reporting cannot be approved in a non-production Redis namespace.",
      statusCode: 500,
      details: { issues: ["HIRAIYA_OFFICIAL_PRODUCTION_REPORTING", "REDIS_KEY_NAMESPACE"] },
    });
  }

  const requestedTtl = parsed.data.SHEETS_CACHE_TTL_MS ?? 0;
  if (requestedTtl > 0) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
      message:
        "Cross-request in-memory Sheets TTL caching (SHEETS_CACHE_TTL_MS > 0) is forbidden in upstash_redis multi-instance mode.",
      statusCode: 500,
      details: { issues: ["SHEETS_CACHE_TTL_MS"] },
    });
  }

  let writeCommandSigningSecret: string | null = null;
  if (mode === "upstash_pc_writer") {
    const rawCmdSecret = parsed.data.WRITE_COMMAND_SIGNING_SECRET ?? "";
    if (rawCmdSecret.length < 32) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message:
          "WRITER_COORDINATION_MODE=upstash_pc_writer requires WRITE_COMMAND_SIGNING_SECRET (>= 32 chars).",
        statusCode: 500,
        details: { issues: ["WRITE_COMMAND_SIGNING_SECRET"] },
      });
    }
    if (
      (parsed.data.SESSION_SECRET && rawCmdSecret === parsed.data.SESSION_SECRET) ||
      (parsed.data.BOT_API_SHARED_SECRET && rawCmdSecret === parsed.data.BOT_API_SHARED_SECRET)
    ) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message:
          "WRITE_COMMAND_SIGNING_SECRET must be distinct from SESSION_SECRET and BOT_API_SHARED_SECRET.",
        statusCode: 500,
        details: { issues: ["WRITE_COMMAND_SIGNING_SECRET"] },
      });
    }
    writeCommandSigningSecret = rawCmdSecret;
  }

  return {
    spreadsheetId: parsed.data.GOOGLE_SHEETS_SPREADSHEET_ID,
    serviceAccountEmail: parsed.data.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    privateKey: parsed.data.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY.replace(/\\n/g, "\n"),
    timeoutMs: parsed.data.GOOGLE_SHEETS_TIMEOUT_MS,
    maxRetries: parsed.data.GOOGLE_SHEETS_MAX_RETRIES,
    coordinationMode: mode,
    singleInstanceWriterMode: false,
    distributedWritesEnabled: parsed.data.DISTRIBUTED_WRITES_ENABLED,
    cacheTtlMs: 0,
    writeCommandSigningSecret,
    upstashRedis: {
      restUrl: restUrl.replace(/\/+$/, ""),
      restToken,
      namespace,
    },
  };
}
