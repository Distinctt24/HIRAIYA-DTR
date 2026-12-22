import crypto from "node:crypto";
import {
  API_ERROR_CODES,
  BOT_AUTH_HEADERS,
  BOT_SIGNATURE_VERSION,
  buildCanonicalBotSigningStringV1,
} from "@hiraiya/core";
import { SheetsDataError } from "@/lib/sheets/errors";

export const BOT_VERSION_HEADER = BOT_AUTH_HEADERS.VERSION;
export const BOT_TIMESTAMP_HEADER = BOT_AUTH_HEADERS.TIMESTAMP;
export const BOT_NONCE_HEADER = BOT_AUTH_HEADERS.NONCE;
export const BOT_SIGNATURE_HEADER = BOT_AUTH_HEADERS.SIGNATURE;
export const IDEMPOTENCY_KEY_HEADER = BOT_AUTH_HEADERS.IDEMPOTENCY_KEY;

export const BOT_MAX_PAST_SKEW_SECONDS = 60;
export const BOT_MAX_FUTURE_SKEW_SECONDS = 15;
const NONCE_TTL_MS = (BOT_MAX_PAST_SKEW_SECONDS + BOT_MAX_FUTURE_SKEW_SECONDS + 30) * 1000;

export function sha256Hex(rawBody: string): string {
  return crypto.createHash("sha256").update(rawBody, "utf8").digest("hex");
}

export function signBotRequest(params: {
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

export interface BotNonceReplayCacheLike {
  recordAndCheckUnique(nonce: string, nowMs?: number): boolean | Promise<boolean>;
}

/**
 * Single-instance in-memory nonce replay cache.
 * Limitation: cleared on process restart; persistent idempotency keys in Google
 * Sheets remain the authoritative duplicate-write safeguard across restarts.
 */
export class NonceReplayCache implements BotNonceReplayCacheLike {
  private readonly seen = new Map<string, number>();

  public recordAndCheckUnique(nonce: string, nowMs = Date.now()): boolean {
    this.prune(nowMs);
    if (this.seen.has(nonce)) {
      return false;
    }
    this.seen.set(nonce, nowMs + NONCE_TTL_MS);
    return true;
  }

  private prune(nowMs: number): void {
    for (const [k, exp] of this.seen.entries()) {
      if (exp <= nowMs) this.seen.delete(k);
    }
  }
}

export async function verifyBotHmacRequest(params: {
  request: Request;
  rawBody: string;
  secret: string;
  nonceCache: BotNonceReplayCacheLike;
  nowMs?: number;
}): Promise<{ idempotencyKey: string | null }> {
  const nowMs = params.nowMs ?? Date.now();
  const version = params.request.headers.get(BOT_VERSION_HEADER)?.trim();
  const timestampRaw = params.request.headers.get(BOT_TIMESTAMP_HEADER)?.trim();
  const nonce = params.request.headers.get(BOT_NONCE_HEADER)?.trim();
  const signature = params.request.headers.get(BOT_SIGNATURE_HEADER)?.trim();
  const idempotencyKey = params.request.headers.get(IDEMPOTENCY_KEY_HEADER)?.trim() || null;

  if (!version || !timestampRaw || !nonce || !signature) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.UNAUTHORIZED,
      message: "Missing required bot authentication headers.",
      statusCode: 401,
    });
  }

  if (version !== BOT_SIGNATURE_VERSION) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.UNAUTHORIZED,
      message: "Unsupported bot signature protocol version.",
      statusCode: 401,
    });
  }

  if (nonce.length < 8 || nonce.length > 128) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.UNAUTHORIZED,
      message: "Malformed bot request nonce.",
      statusCode: 401,
    });
  }

  if (!/^\d{10,13}$/.test(timestampRaw)) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.UNAUTHORIZED,
      message: "Malformed bot request timestamp.",
      statusCode: 401,
    });
  }

  const timestampSec = Number(timestampRaw);
  const nowSec = Math.floor(nowMs / 1000);
  if (nowSec - timestampSec > BOT_MAX_PAST_SKEW_SECONDS) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.UNAUTHORIZED,
      message: "Bot request timestamp has expired.",
      statusCode: 401,
    });
  }
  if (timestampSec - nowSec > BOT_MAX_FUTURE_SKEW_SECONDS) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.UNAUTHORIZED,
      message: "Bot request timestamp is excessively in the future.",
      statusCode: 401,
    });
  }

  const url = new URL(params.request.url);
  const expectedSig = signBotRequest({
    method: params.request.method,
    pathname: url.pathname,
    search: url.search,
    timestamp: timestampRaw,
    nonce,
    idempotencyKey,
    rawBody: params.rawBody,
    secret: params.secret,
  });

  const sigBuf = Buffer.from(signature, "utf8");
  const expBuf = Buffer.from(expectedSig, "utf8");
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.UNAUTHORIZED,
      message: "Invalid bot request signature.",
      statusCode: 401,
    });
  }

  if (!(await params.nonceCache.recordAndCheckUnique(nonce, nowMs))) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.UNAUTHORIZED,
      message: "Replayed bot request detected.",
      statusCode: 401,
    });
  }

  return { idempotencyKey };
}
