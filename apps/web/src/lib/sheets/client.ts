import { google } from "googleapis";
import { API_ERROR_CODES } from "@hiraiya/core";
import { CachedSheetsTransport, type CachedSheetsOptions } from "./cache";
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
  response?: {
    status?: number;
    headers?: Record<string, string | string[] | undefined>;
  };
  message?: string;
}

function parseRetryAfterMs(err: unknown): number | null {
  const e = err as HttpLikeError | undefined;
  const headers = e?.response?.headers;
  if (!headers) return null;
  const raw = headers["retry-after"] ?? headers["Retry-After"];
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (!val) return null;
  const sec = Number(val);
  if (Number.isFinite(sec) && sec > 0) {
    return Math.round(sec * 1000);
  }
  const parsedDate = Date.parse(val);
  if (Number.isFinite(parsedDate)) {
    const delta = parsedDate - Date.now();
    return delta > 0 ? delta : null;
  }
  return null;
}

function classifyGoogleApiError(err: unknown): {
  statusCode: number;
  retryable: boolean;
  retryAfterMs: number | null;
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
      retryAfterMs: parseRetryAfterMs(err),
      code: API_ERROR_CODES.RATE_LIMITED,
      message: `Google Sheets API rate limit exceeded: ${rawMsg}`,
    };
  }
  if (httpStatus >= 500 || e?.code === "ETIMEDOUT" || e?.code === "ECONNRESET" || e?.code === "ABORT_ERR") {
    return {
      statusCode: 503,
      retryable: true,
      retryAfterMs: null,
      code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
      message: `Temporary Google Sheets API failure: ${rawMsg}`,
    };
  }
  return {
    statusCode: httpStatus >= 400 && httpStatus < 500 ? httpStatus : 500,
    retryable: false,
    retryAfterMs: null,
    code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
    message: `Google Sheets API request failed: ${rawMsg}`,
  };
}

export interface RetryPolicyOptions {
  readonly maxRetries: number;
  readonly baseDelayMs?: number;
  readonly maxDelayMs?: number;
  readonly timeoutMs: number;
  readonly sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Distinct read/write sliding-window quota pacer aligned with Google Sheets API v4
 * per-user quotas (60 read req/min/user, 60 write req/min/user). Defaults to 54/min
 * each (10% safety headroom) so simultaneous 20–30 intern bursts stay below hard
 * HTTP 429 walls without dropping or reordering serial single-writer operations.
 */
export class SheetsQuotaPacer {
  private readonly readTimestamps: number[] = [];
  private readonly writeTimestamps: number[] = [];
  private readonly maxReadsPerWindow: number;
  private readonly maxWritesPerWindow: number;
  private readonly windowMs: number;
  private readonly nowMs: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(options?: {
    maxReadsPerMinute?: number;
    maxWritesPerMinute?: number;
    windowMs?: number;
    nowMs?: () => number;
    sleep?: (ms: number) => Promise<void>;
  }) {
    this.maxReadsPerWindow = options?.maxReadsPerMinute ?? 54;
    this.maxWritesPerWindow = options?.maxWritesPerMinute ?? 54;
    this.windowMs = options?.windowMs ?? 60_000;
    this.nowMs = options?.nowMs ?? (() => Date.now());
    this.sleep = options?.sleep ?? defaultSleep;
  }

  public async acquire(kind: "read" | "write"): Promise<void> {
    const bucket = kind === "read" ? this.readTimestamps : this.writeTimestamps;
    const limit = kind === "read" ? this.maxReadsPerWindow : this.maxWritesPerWindow;

    while (true) {
      const now = this.nowMs();
      const cutoff = now - this.windowMs;
      while (bucket.length > 0 && bucket[0]! <= cutoff) {
        bucket.shift();
      }
      if (bucket.length < limit) {
        bucket.push(now);
        return;
      }
      const waitMs = Math.max(50, bucket[0]! + this.windowMs - now + 25);
      await this.sleep(waitMs);
    }
  }
}

/**
 * Executes an async Sheets call with timeout and bounded exponential backoff
 * on retryable failures (429 rate limits with Retry-After support, 5xx errors,
 * network timeouts). Non-retryable 4xx errors fail fast without blind retries.
 */
export async function executeWithRetry<T>(
  operationName: string,
  fn: () => Promise<T>,
  options: RetryPolicyOptions,
  allowRetry = true,
): Promise<T> {
  const sleep = options.sleep ?? defaultSleep;
  const baseDelay = options.baseDelayMs ?? 150;
  const maxDelay = options.maxDelayMs ?? 4_000;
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

      const expDelayMs = Math.min(baseDelay * Math.pow(2, attempt), maxDelay);
      const delayMs =
        classified.retryAfterMs !== null
          ? Math.min(classified.retryAfterMs, maxDelay)
          : expDelayMs;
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
 * `Interns` bypass by default, or single-writer write-invalidated cache +
 * distinct read/write `SheetsQuotaPacer` when configured for the PC writer).
 * Server-side only; never imported into client components.
 */
export class GoogleSheetsTransport implements SheetsTransport {
  private readonly cached: CachedSheetsTransport;

  constructor(
    config: GoogleSheetsConfig,
    options?: {
      readonly cacheOptions?: CachedSheetsOptions;
      readonly quotaPacer?: SheetsQuotaPacer;
    },
  ) {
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
    const pacer = options?.quotaPacer;

    const rawTransport: SheetsTransport = {
      async getValues(range: string): Promise<string[][]> {
        return executeWithRetry(
          `getValues:${range}`,
          async () => {
            if (pacer) await pacer.acquire("read");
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
            if (pacer) await pacer.acquire("write");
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
            if (pacer) await pacer.acquire("write");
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
            if (pacer) await pacer.acquire("write");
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
            if (pacer) await pacer.acquire("write");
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

    this.cached = new CachedSheetsTransport(rawTransport, options?.cacheOptions);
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
