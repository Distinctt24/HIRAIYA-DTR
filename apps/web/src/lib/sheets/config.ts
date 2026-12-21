import { z } from "zod";
import { API_ERROR_CODES } from "@hiraiya/core";
import { SheetsDataError } from "./errors";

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
  SINGLE_INSTANCE_WRITER_MODE: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
});

export interface GoogleSheetsConfig {
  readonly spreadsheetId: string;
  readonly serviceAccountEmail: string;
  readonly privateKey: string;
  readonly timeoutMs: number;
  readonly maxRetries: number;
  readonly singleInstanceWriterMode: boolean;
}

/**
 * Parses and validates server-side Google Sheets environment variables.
 * Enforces the MVP single-instance writer assumption when enabled.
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

  if (!parsed.data.SINGLE_INSTANCE_WRITER_MODE) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
      message:
        "Unsupported multi-instance writer configuration: MVP in-process write locking requires SINGLE_INSTANCE_WRITER_MODE=true.",
      statusCode: 500,
    });
  }

  return {
    spreadsheetId: parsed.data.GOOGLE_SHEETS_SPREADSHEET_ID,
    serviceAccountEmail: parsed.data.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    privateKey: parsed.data.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY.replace(/\\n/g, "\n"),
    timeoutMs: parsed.data.GOOGLE_SHEETS_TIMEOUT_MS,
    maxRetries: parsed.data.GOOGLE_SHEETS_MAX_RETRIES,
    singleInstanceWriterMode: parsed.data.SINGLE_INSTANCE_WRITER_MODE,
  };
}
