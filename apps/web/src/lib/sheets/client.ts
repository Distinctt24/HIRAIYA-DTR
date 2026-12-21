import { google } from "googleapis";
import { API_ERROR_CODES } from "@hiraiya/core";
import { CachedSheetsTransport } from "./cache";
import type { GoogleSheetsConfig } from "./config";
import { SheetsDataError, redactSensitiveText } from "./errors";

export interface BatchUpdateValueRange {
  readonly range: string;
  readonly values: string[][];
}

/**
 * Low-level Google Sheets API v4 transport abstraction.
 * Allows concrete `googleapis` execution in production and strict offline
 * simulation in automated Vitest integration suites.
 */
export interface SheetsTransport {
  getValues(range: string): Promise<string[][]>;
  appendRow(range: string, row: string[]): Promise<void>;
  updateRow(range: string, row: string[]): Promise<void>;
  batchUpdateValues(data: readonly BatchUpdateValueRange[]): Promise<void>;
  clearRange(range: string): Promise<void>;
}

interface HttpLikeError {
  code?: number | string;
  status?: number;
  response?: { status?: number };
  message?: string;
}

function classifyGoogleApiError(err: unknown): {
  statusCode: number;
  retryable: boolean;
  code: (typeof API_ERROR_CODES)[keyof typeof API_ERROR_CODES];
  message: string;
} {
  const e = err as HttpLikeError | undefined;
  const httpStatus = e?.response?.status ?? e?.status ?? (typeof e?.code === "number" ? e.code : 0);
  const rawMsg = redactSensitiveText(e?.message ?? "Unexpected Google Sheets API error");

  if (httpStatus === 429) {
    return {
      statusCode: 429,
      retryable: true,
      code: API_ERROR_CODES.RATE_LIMITED,
      message: `Google Sheets API rate limit exceeded: ${rawMsg}`,
    };
  }
  if (httpStatus >= 500 || e?.code === "ETIMEDOUT" || e?.code === "ECONNRESET" || e?.code === "ABORT_ERR") {
    return {
      statusCode: 503,
      retryable: true,
      code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
      message: `Temporary Google Sheets API failure: ${rawMsg}`,
    };
  }
  return {
    statusCode: httpStatus >= 400 && httpStatus < 500 ? httpStatus : 500,
    retryable: false,
    code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
    message: `Google Sheets API request failed: ${rawMsg}`,
  };
}

export interface RetryPolicyOptions {
  readonly maxRetries: number;
  readonly baseDelayMs?: number;
  readonly timeoutMs: number;
  readonly sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Executes an async Sheets call with timeout and bounded exponential backoff
 * on retryable failures (429 rate limits, 5xx errors, network timeouts).
 * Non-retryable 4xx errors fail fast without blind retries.
 */
export async function executeWithRetry<T>(
  operationName: string,
  fn: () => Promise<T>,
  options: RetryPolicyOptions,
  allowRetry = true,
): Promise<T> {
  const sleep = options.sleep ?? defaultSleep;
  const baseDelay = options.baseDelayMs ?? 150;
  const attempts = allowRetry ? options.maxRetries + 1 : 1;

  let lastError: SheetsDataError | null = null;

  for (let attempt = 0; attempt < attempts; attempt++) {
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => {
          reject(
            Object.assign(new Error(`Operation "${operationName}" timed out after ${options.timeoutMs}ms`), {
              code: "ETIMEDOUT",
            }),
          );
        }, options.timeoutMs);
      });

      const result = await Promise.race([fn(), timeoutPromise]);
      if (timeoutHandle) clearTimeout(timeoutHandle);
      return result;
    } catch (err) {
      if (timeoutHandle) clearTimeout(timeoutHandle);
      if (err instanceof SheetsDataError && !err.retryable) {
        throw err;
      }
      const classified = classifyGoogleApiError(err);
      lastError = new SheetsDataError({
        code: classified.code,
        message: classified.message,
        statusCode: classified.statusCode,
        retryable: classified.retryable,
      });

      if (!classified.retryable || attempt >= attempts - 1) {
        throw lastError;
      }

      const delayMs = baseDelay * Math.pow(2, attempt);
      await sleep(delayMs);
    }
  }

  throw (
    lastError ??
    new SheetsDataError({
      code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
      message: `Operation "${operationName}" failed after retries.`,
      statusCode: 503,
    })
  );
}

/**
 * Production Google Sheets API v4 Transport (Service Account, RAW input mode)
 * wrapped with `CachedSheetsTransport` (5s write-invalidated read cache with
 * `Interns` bypass and stale in-flight read generation protection).
 * Server-side only; never imported into client components.
 */
export class GoogleSheetsTransport implements SheetsTransport {
  private readonly cached: CachedSheetsTransport;

  constructor(config: GoogleSheetsConfig) {
    const auth = new google.auth.JWT({
      email: config.serviceAccountEmail,
      key: config.privateKey,
      scopes: ["https://www.googleapis.com/auth/spreadsheets"],
    });

    const sheets = google.sheets({ version: "v4", auth });
    const spreadsheetId = config.spreadsheetId;
    const retryOptions: RetryPolicyOptions = {
      maxRetries: config.maxRetries,
      timeoutMs: config.timeoutMs,
    };

    const rawTransport: SheetsTransport = {
      async getValues(range: string): Promise<string[][]> {
        return executeWithRetry(
          `getValues:${range}`,
          async () => {
            const res = await sheets.spreadsheets.values.get({
              spreadsheetId,
              range,
              valueRenderOption: "UNFORMATTED_VALUE",
            });
            const values = res.data.values;
            if (!values) return [];
            if (!Array.isArray(values)) {
              throw new SheetsDataError({
                code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
                message: "Unexpected malformed response from Google Sheets values.get.",
              });
            }
            return values.map((row) =>
              row.map((cell) => (cell === null || cell === undefined ? "" : String(cell))),
            );
          },
          retryOptions,
          true,
        );
      },

      async appendRow(range: string, row: string[]): Promise<void> {
        await executeWithRetry(
          `appendRow:${range}`,
          async () => {
            await sheets.spreadsheets.values.append({
              spreadsheetId,
              range,
              valueInputOption: "RAW",
              insertDataOption: "INSERT_ROWS",
              requestBody: { values: [row] },
            });
          },
          retryOptions,
          false,
        );
      },

      async updateRow(range: string, row: string[]): Promise<void> {
        await executeWithRetry(
          `updateRow:${range}`,
          async () => {
            await sheets.spreadsheets.values.update({
              spreadsheetId,
              range,
              valueInputOption: "RAW",
              requestBody: { values: [row] },
            });
          },
          retryOptions,
          true,
        );
      },

      async batchUpdateValues(data: readonly BatchUpdateValueRange[]): Promise<void> {
        if (data.length === 0) return;
        await executeWithRetry(
          "batchUpdateValues",
          async () => {
            await sheets.spreadsheets.values.batchUpdate({
              spreadsheetId,
              requestBody: {
                valueInputOption: "RAW",
                data: data.map((d) => ({ range: d.range, values: d.values })),
              },
            });
          },
          retryOptions,
          true,
        );
      },

      async clearRange(range: string): Promise<void> {
        await executeWithRetry(
          `clearRange:${range}`,
          async () => {
            await sheets.spreadsheets.values.clear({
              spreadsheetId,
              range,
            });
          },
          retryOptions,
          true,
        );
      },
    };

    this.cached = new CachedSheetsTransport(rawTransport);
  }

  public getValues(range: string): Promise<string[][]> {
    return this.cached.getValues(range);
  }

  public appendRow(range: string, row: string[]): Promise<void> {
    return this.cached.appendRow(range, row);
  }

  public updateRow(range: string, row: string[]): Promise<void> {
    return this.cached.updateRow(range, row);
  }

  public batchUpdateValues(data: readonly BatchUpdateValueRange[]): Promise<void> {
    return this.cached.batchUpdateValues(data);
  }

  public clearRange(range: string): Promise<void> {
    return this.cached.clearRange(range);
  }
}
