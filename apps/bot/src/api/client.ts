import crypto from "node:crypto";
import { z } from "zod";
import {
  API_ERROR_CODES,
  BOT_AUTH_HEADERS,
  BOT_SIGNATURE_VERSION,
  buildCanonicalBotSigningStringV1,
  type AttendanceSession,
  type CorrectionRequest,
  type CorrectionRequestType,
  type DailySummary,
  type InternshipProgress,
  type ShiftEvent,
  type ShiftSnapshot,
} from "@hiraiya/core";
import {
  AUTHORIZED_VERCEL_BYPASS_ORIGINS,
  assertValidBotApiBaseUrl,
  redactBotSecrets,
} from "../config/env";

export const VERCEL_PROTECTION_BYPASS_HEADER = "x-vercel-protection-bypass";

export class BotApiError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly retryable: boolean;

  constructor(params: {
    code: string;
    message: string;
    statusCode: number;
    retryable?: boolean;
  }) {
    super(params.message);
    this.name = "BotApiError";
    this.code = params.code;
    this.statusCode = params.statusCode;
    this.retryable = params.retryable ?? false;
  }
}

export interface BotTimeInResponse {
  session: AttendanceSession;
  idempotentReplay: boolean;
  requiresSupervisorApproval: boolean;
  shift?: ShiftSnapshot | null;
}

export interface BotTimeOutResponse {
  session: AttendanceSession;
  dailySummaries: DailySummary[];
  progress: InternshipProgress;
  idempotentReplay: boolean;
  shift?: ShiftSnapshot | null;
}

export interface BotProgressResponse {
  internId: string;
  fullName: string;
  activeSession: AttendanceSession | null;
  progress: InternshipProgress | null;
  openShift?: ShiftSnapshot | null;
}

export interface BotShiftEventResponse {
  event: ShiftEvent;
  snapshot: ShiftSnapshot;
  idempotentReplay: boolean;
}

export interface QueuedRegistrationSummary {
  requestId: string;
  discordUserId: string;
  discordUsername: string;
  guildNickname: string;
  guildId: string;
  matchedRoleIds: string[];
  status: string;
  createdAt: string;
}

export interface BotRegistrationDecisionResponse {
  request: {
    requestId: string;
    status: "APPROVED" | "DENIED";
    reviewedBy: string | null;
    reviewedAt: string | null;
  };
  idempotentReplay: boolean;
}

export interface BotCorrectionResponse {
  request: CorrectionRequest;
  idempotentReplay: boolean;
}

export interface BotCorrectionInput {
  discordUserId: string;
  idempotencyKey: string;
  attendanceDate: string;
  requestType: CorrectionRequestType;
  targetSessionId?: string | null;
  proposedStartTimestamp?: string | null;
  proposedEndTimestamp?: string | null;
  reason: string;
}

export type BotOperationState =
  | "QUEUED"
  | "EXECUTING"
  | "SUCCEEDED"
  | "FAILED"
  | "EXPIRED"
  | "AMBIGUOUS";

export interface BotOperationStatusResponse {
  readonly commandId: string;
  readonly operationType: string;
  readonly state: BotOperationState;
  readonly statusCode: number;
  readonly resultData: Readonly<Record<string, unknown>> | null;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly updatedAt: string;
}

export class BotPendingOperationError extends BotApiError {
  public readonly commandId: string;
  public readonly operationState: BotOperationState;
  public readonly statusUrl: string;

  constructor(params: {
    commandId: string;
    operationState: BotOperationState;
    statusUrl: string;
    message: string;
  }) {
    super({
      code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
      message: params.message,
      statusCode: 202,
      retryable: false,
    });
    this.name = "BotPendingOperationError";
    this.commandId = params.commandId;
    this.operationState = params.operationState;
    this.statusUrl = params.statusUrl;
  }
}

export interface SharedAttendanceApiClient {
  timeIn(input: { discordUserId: string; idempotencyKey: string }): Promise<BotTimeInResponse>;
  timeOut(input: { discordUserId: string; idempotencyKey: string }): Promise<BotTimeOutResponse>;
  recordShiftEvent?(input: {
    discordUserId: string;
    eventType:
      | "BREAK_OUT"
      | "LUNCH_BREAK_OUT"
      | "BREAK_1_OUT"
      | "BREAK_2_OUT"
      | "BREAK_IN"
      | "SESSION_PAUSE"
      | "SESSION_RESUME";
    idempotencyKey: string;
  }): Promise<BotShiftEventResponse>;
  getProgress(discordUserId: string): Promise<BotProgressResponse>;
  submitCorrection(input: BotCorrectionInput): Promise<BotCorrectionResponse>;
  getOperationStatus?(input: {
    commandId: string;
    discordUserId: string;
  }): Promise<BotOperationStatusResponse | null>;
  listQueuedRegistrations?(): Promise<{ queued: QueuedRegistrationSummary[] }>;
  markRegistrationNotified?(input: {
    requestId: string;
    discordMessageId: string;
    discordChannelId: string;
  }): Promise<unknown>;
  submitRegistrationDecision?(input: {
    requestId: string;
    reviewerDiscordUserId: string;
    decision: "APPROVED" | "DENIED";
    idempotencyKey: string;
  }): Promise<BotRegistrationDecisionResponse>;
}

const ApiEnvelopeSchema = z.discriminatedUnion("ok", [
  z.object({
    ok: z.literal(true),
    data: z.unknown(),
    meta: z.object({ serverTime: z.string() }).optional(),
  }),
  z.object({
    ok: z.literal(false),
    error: z.object({
      code: z.string(),
      message: z.string(),
    }),
  }),
]);

export function sha256Hex(rawBody: string): string {
  return crypto.createHash("sha256").update(rawBody, "utf8").digest("hex");
}

export function signBotRequestV1(params: {
  method: string;
  pathname: string;
  search?: string;
  timestamp: string;
  nonce: string;
  idempotencyKey?: string | null;
  rawBody: string;
  secret: string;
}): string {
  const canonical = buildCanonicalBotSigningStringV1({
    version: BOT_SIGNATURE_VERSION,
    method: params.method,
    pathname: params.pathname,
    search: params.search,
    timestamp: params.timestamp,
    nonce: params.nonce,
    idempotencyKey: params.idempotencyKey,
    bodySha256Hex: sha256Hex(params.rawBody),
  });
  return crypto.createHmac("sha256", params.secret).update(canonical, "utf8").digest("hex");
}

export interface HttpBotClientOptions {
  readonly baseUrl: string;
  readonly sharedSecret: string;
  readonly vercelProtectionBypassSecret?: string;
  readonly timeoutMs?: number;
  readonly maxRetries?: number;
  readonly maxRetryDelayMs?: number;
  readonly fetchImpl?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly nowMs?: () => number;
  readonly generateNonce?: () => string;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Signed HTTP client for the HIRAIYA Shared Authenticated REST API.
 *
 * Security & Reliability Guarantees:
 * - Signs every attempt with protocol `v1` HMAC-SHA256 covering method, pathname,
 *   canonical query, timestamp, fresh nonce, idempotency key, and body digest.
 * - Generates a fresh nonce, timestamp, and signature on every retry while
 *   preserving the exact same `X-Idempotency-Key` (`discord:${interaction.id}`).
 * - Optional `x-vercel-protection-bypass` header is attached ONLY for explicitly
 *   authorized HTTPS staging origins and never sent over HTTP or to other hosts.
 * - Uses `redirect: "manual"` and rejects unexpected 3xx redirects without
 *   forwarding HMAC or Vercel bypass credentials to another host.
 * - Retries only transient failures (network errors, timeouts, 429, 5xx) within
 *   configured bounds; permanent 4xx errors fail fast.
 */
export class HttpSharedAttendanceApiClient implements SharedAttendanceApiClient {
  private readonly baseUrl: string;
  private readonly baseOrigin: string;
  private readonly sharedSecret: string;
  private readonly vercelProtectionBypassSecret: string | undefined;
  private readonly redactedSecrets: readonly string[];
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly maxRetryDelayMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly nowMs: () => number;
  private readonly generateNonce: () => string;

  constructor(options: HttpBotClientOptions) {
    const trimmedBypass = options.vercelProtectionBypassSecret?.trim() || undefined;
    if (trimmedBypass !== undefined) {
      if (trimmedBypass.length < 16 || /[\r\n\s]/.test(trimmedBypass)) {
        throw new Error(
          "Invalid VERCEL_AUTOMATION_BYPASS_SECRET: must be at least 16 non-whitespace characters.",
        );
      }
    }

    const normalizedOrigin = assertValidBotApiBaseUrl(options.baseUrl, trimmedBypass);
    this.baseUrl = normalizedOrigin;
    this.baseOrigin = normalizedOrigin;
    this.sharedSecret = options.sharedSecret;
    this.vercelProtectionBypassSecret = trimmedBypass;
    this.redactedSecrets = trimmedBypass
      ? [this.sharedSecret, trimmedBypass]
      : [this.sharedSecret];
    this.timeoutMs = options.timeoutMs ?? 15000;
    this.maxRetries = options.maxRetries ?? 2;
    this.maxRetryDelayMs = options.maxRetryDelayMs ?? 3000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? defaultSleep;
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.generateNonce = options.generateNonce ?? (() => crypto.randomBytes(16).toString("hex"));
  }

  private async request<T>(params: {
    method: "GET" | "POST";
    pathWithQuery: string;
    body?: Record<string, unknown>;
    idempotencyKey?: string;
  }): Promise<T> {
    if (!params.pathWithQuery.startsWith("/") || params.pathWithQuery.startsWith("//")) {
      throw new BotApiError({
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: "Refused non-relative or cross-origin API request path.",
        statusCode: 400,
        retryable: false,
      });
    }

    const fullUrl = new URL(params.pathWithQuery, this.baseOrigin);
    if (fullUrl.origin !== this.baseOrigin) {
      throw new BotApiError({
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: "Refused cross-origin API request destination.",
        statusCode: 400,
        retryable: false,
      });
    }

    const rawBody = params.body ? JSON.stringify(params.body) : "";
    const totalAttempts = this.maxRetries + 1;

    let lastError: BotApiError | null = null;

    for (let attempt = 0; attempt < totalAttempts; attempt++) {
      const timestamp = String(Math.floor(this.nowMs() / 1000));
      const nonce = this.generateNonce();
      const signature = signBotRequestV1({
        method: params.method,
        pathname: fullUrl.pathname,
        search: fullUrl.search,
        timestamp,
        nonce,
        idempotencyKey: params.idempotencyKey ?? null,
        rawBody,
        secret: this.sharedSecret,
      });

      const headers: Record<string, string> = {
        [BOT_AUTH_HEADERS.VERSION]: BOT_SIGNATURE_VERSION,
        [BOT_AUTH_HEADERS.TIMESTAMP]: timestamp,
        [BOT_AUTH_HEADERS.NONCE]: nonce,
        [BOT_AUTH_HEADERS.SIGNATURE]: signature,
      };
      if (
        this.vercelProtectionBypassSecret &&
        fullUrl.protocol === "https:" &&
        (AUTHORIZED_VERCEL_BYPASS_ORIGINS as readonly string[]).includes(fullUrl.origin)
      ) {
        headers[VERCEL_PROTECTION_BYPASS_HEADER] = this.vercelProtectionBypassSecret;
      }
      if (params.idempotencyKey) {
        headers[BOT_AUTH_HEADERS.IDEMPOTENCY_KEY] = params.idempotencyKey;
      }
      if (params.method === "POST") {
        headers["content-type"] = "application/json";
      }

      try {
        const res = await this.fetchImpl(fullUrl.toString(), {
          method: params.method,
          headers,
          redirect: "manual",
          ...(params.method === "POST" ? { body: rawBody } : {}),
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        if (res.status >= 300 && res.status < 400) {
          throw new BotApiError({
            code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
            message:
              "Attendance service returned an unexpected redirect response; request aborted without forwarding credentials.",
            statusCode: res.status,
            retryable: false,
          });
        }

        let parsedJson: unknown;
        try {
          parsedJson = await res.json();
        } catch {
          throw new BotApiError({
            code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
            message: "Received an invalid response from the attendance service.",
            statusCode: res.status || 502,
            retryable: res.status >= 500,
          });
        }

        const envelope = ApiEnvelopeSchema.safeParse(parsedJson);
        if (!envelope.success) {
          throw new BotApiError({
            code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
            message: "Attendance service returned a malformed response envelope.",
            statusCode: res.status || 502,
            retryable: res.status >= 500,
          });
        }

        if (res.status === 202) {
          const pendingData =
            envelope.data.ok && envelope.data.data && typeof envelope.data.data === "object"
              ? (envelope.data.data as Record<string, unknown>)
              : null;
          const cmdId = typeof pendingData?.commandId === "string" ? pendingData.commandId : "";
          const opState =
            typeof pendingData?.state === "string"
              ? (pendingData.state as BotOperationState)
              : "QUEUED";
          const statusUrl =
            typeof pendingData?.statusUrl === "string"
              ? pendingData.statusUrl
              : cmdId
                ? `/api/operations/${cmdId}`
                : "";
          const pendingMsg =
            typeof pendingData?.message === "string"
              ? redactBotSecrets(pendingData.message, this.redactedSecrets)
              : "Your request was accepted and is awaiting authoritative Google Sheets confirmation. Do not submit a duplicate request; check My Progress or My DTR to confirm.";
          if (cmdId) {
            throw new BotPendingOperationError({
              commandId: cmdId,
              operationState: opState,
              statusUrl,
              message: pendingMsg,
            });
          }
          throw new BotApiError({
            code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
            message: pendingMsg,
            statusCode: 202,
            retryable: false,
          });
        }

        if (res.ok && envelope.data.ok) {
          return envelope.data.data as T;
        }

        const errCode = envelope.data.ok ? API_ERROR_CODES.STORAGE_UNAVAILABLE : envelope.data.error.code;
        const errMsg = envelope.data.ok
          ? "Unexpected API error."
          : redactBotSecrets(envelope.data.error.message, this.redactedSecrets);

        const retryable = res.status === 429 || res.status >= 500;
        lastError = new BotApiError({
          code: errCode,
          message: errMsg,
          statusCode: res.status,
          retryable,
        });

        if (!retryable || attempt >= totalAttempts - 1) {
          throw lastError;
        }

        const retryAfterRaw = res.headers.get("retry-after");
        const retryAfterSec = retryAfterRaw ? Number(retryAfterRaw) : NaN;
        const delayMs =
          Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(retryAfterSec * 1000, this.maxRetryDelayMs)
            : Math.min(200 * Math.pow(2, attempt), this.maxRetryDelayMs);

        await this.sleep(delayMs);
      } catch (err) {
        if (err instanceof BotApiError && !err.retryable) {
          throw err;
        }

        const rawMsg = err instanceof Error ? err.message : "Network error";
        const isTimeout =
          (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError")) ||
          rawMsg.toLowerCase().includes("timeout");

        lastError =
          err instanceof BotApiError
            ? err
            : new BotApiError({
                code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
                message: redactBotSecrets(
                  isTimeout
                    ? "Attendance service request timed out."
                    : `Unable to reach attendance service: ${rawMsg}`,
                  this.redactedSecrets,
                ),
                statusCode: 503,
                retryable: true,
              });

        if (attempt >= totalAttempts - 1) {
          throw lastError;
        }
        await this.sleep(Math.min(200 * Math.pow(2, attempt), this.maxRetryDelayMs));
      }
    }

    throw (
      lastError ??
      new BotApiError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message: "Attendance service is temporarily unavailable.",
        statusCode: 503,
      })
    );
  }

  public async timeIn(input: {
    discordUserId: string;
    idempotencyKey: string;
  }): Promise<BotTimeInResponse> {
    return this.request<BotTimeInResponse>({
      method: "POST",
      pathWithQuery: "/api/bot/time-in",
      body: { discordUserId: input.discordUserId },
      idempotencyKey: input.idempotencyKey,
    });
  }

  public async timeOut(input: {
    discordUserId: string;
    idempotencyKey: string;
  }): Promise<BotTimeOutResponse> {
    return this.request<BotTimeOutResponse>({
      method: "POST",
      pathWithQuery: "/api/bot/time-out",
      body: { discordUserId: input.discordUserId },
      idempotencyKey: input.idempotencyKey,
    });
  }

  public async getProgress(discordUserId: string): Promise<BotProgressResponse> {
    const query = new URLSearchParams({ discordUserId }).toString();
    return this.request<BotProgressResponse>({
      method: "GET",
      pathWithQuery: `/api/bot/progress?${query}`,
    });
  }

  public async submitCorrection(input: BotCorrectionInput): Promise<BotCorrectionResponse> {
    return this.request<BotCorrectionResponse>({
      method: "POST",
      pathWithQuery: "/api/bot/corrections",
      body: {
        discordUserId: input.discordUserId,
        targetSessionId: input.targetSessionId ?? null,
        attendanceDate: input.attendanceDate,
        requestType: input.requestType,
        proposedStartTimestamp: input.proposedStartTimestamp ?? null,
        proposedEndTimestamp: input.proposedEndTimestamp ?? null,
        reason: input.reason,
      },
      idempotencyKey: input.idempotencyKey,
    });
  }

  public async recordShiftEvent(input: {
    discordUserId: string;
    eventType:
      | "BREAK_OUT"
      | "LUNCH_BREAK_OUT"
      | "BREAK_1_OUT"
      | "BREAK_2_OUT"
      | "BREAK_IN"
      | "SESSION_PAUSE"
      | "SESSION_RESUME";
    idempotencyKey: string;
  }): Promise<BotShiftEventResponse> {
    return this.request<BotShiftEventResponse>({
      method: "POST",
      pathWithQuery: "/api/bot/shift-event",
      body: {
        discordUserId: input.discordUserId,
        eventType: input.eventType,
      },
      idempotencyKey: input.idempotencyKey,
    });
  }

  public async listQueuedRegistrations(): Promise<{ queued: QueuedRegistrationSummary[] }> {
    return this.request<{ queued: QueuedRegistrationSummary[] }>({
      method: "GET",
      pathWithQuery: "/api/bot/registrations",
    });
  }

  public async markRegistrationNotified(input: {
    requestId: string;
    discordMessageId: string;
    discordChannelId: string;
  }): Promise<unknown> {
    return this.request({
      method: "POST",
      pathWithQuery: "/api/bot/registrations",
      body: {
        action: "MARK_NOTIFIED",
        requestId: input.requestId,
        discordMessageId: input.discordMessageId,
        discordChannelId: input.discordChannelId,
      },
      idempotencyKey: `notify:${input.requestId}`,
    });
  }

  public async submitRegistrationDecision(input: {
    requestId: string;
    reviewerDiscordUserId: string;
    decision: "APPROVED" | "DENIED";
    idempotencyKey: string;
  }): Promise<BotRegistrationDecisionResponse> {
    return this.request<BotRegistrationDecisionResponse>({
      method: "POST",
      pathWithQuery: "/api/bot/registrations",
      body: {
        action: "REVIEW_DECISION",
        requestId: input.requestId,
        reviewerDiscordUserId: input.reviewerDiscordUserId,
        decision: input.decision,
      },
      idempotencyKey: input.idempotencyKey,
    });
  }

  public async getOperationStatus(input: {
    commandId: string;
    discordUserId: string;
  }): Promise<BotOperationStatusResponse | null> {
    if (!/^CMD-[a-zA-Z0-9-]{8,64}$/.test(input.commandId)) {
      return null;
    }
    const query = new URLSearchParams({ discordUserId: input.discordUserId }).toString();
    try {
      return await this.request<BotOperationStatusResponse>({
        method: "GET",
        pathWithQuery: `/api/operations/${encodeURIComponent(input.commandId)}?${query}`,
      });
    } catch (err) {
      if (err instanceof BotApiError && err.statusCode === 404) {
        return null;
      }
      throw err;
    }
  }
}
