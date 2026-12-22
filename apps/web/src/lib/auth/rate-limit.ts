import { API_ERROR_CODES } from "@hiraiya/core";
import { SheetsDataError } from "@/lib/sheets/errors";

export interface RateLimitRule {
  readonly bucket: string;
  readonly limit: number;
  readonly windowMs: number;
}

export const RATE_LIMIT_RULES = {
  OAUTH_LOGIN: { bucket: "oauth_login", limit: 20, windowMs: 60_000 },
  OAUTH_CALLBACK: { bucket: "oauth_callback", limit: 20, windowMs: 60_000 },
  WEB_READ: { bucket: "web_read", limit: 120, windowMs: 60_000 },
  WEB_MUTATION: { bucket: "web_mutation", limit: 30, windowMs: 60_000 },
  BOT_MUTATION: { bucket: "bot_mutation", limit: 60, windowMs: 60_000 },
  ADMIN_MUTATION: { bucket: "admin_mutation", limit: 30, windowMs: 60_000 },
  REPORT_EXPORT: { bucket: "report_export", limit: 20, windowMs: 60_000 },
} as const satisfies Record<string, RateLimitRule>;

/**
 * Extracts client IP without blindly trusting X-Forwarded-For.
 * When `trustedProxyCount === 0` (default), X-Forwarded-For is ignored completely.
 */
export function extractClientIp(request: Request, trustedProxyCount: number): string {
  if (trustedProxyCount > 0) {
    const xff = request.headers.get("x-forwarded-for");
    if (xff) {
      const parts = xff
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length > 0) {
        const idx = Math.max(0, parts.length - trustedProxyCount);
        return parts[idx] ?? "unknown";
      }
    }
  }
  return request.headers.get("x-real-ip")?.trim() || "direct-client";
}

export interface RateLimitCheckResult {
  readonly allowed: boolean;
  readonly retryAfterSeconds: number;
  readonly remaining: number;
}

export interface RateLimiterLike {
  check(
    rule: RateLimitRule,
    subjectKey: string,
    nowMs?: number,
  ): RateLimitCheckResult | Promise<RateLimitCheckResult>;
  assertAllowed(rule: RateLimitRule, subjectKey: string, nowMs?: number): void | Promise<void>;
}

/**
 * Single-instance in-memory sliding-window rate limiter.
 * Limitation: counters reset on process restart and do not coordinate across
 * multiple instances; suitable for the single-instance MVP architecture.
 */
export class SlidingWindowRateLimiter implements RateLimiterLike {
  private readonly hits = new Map<string, number[]>();

  public check(
    rule: RateLimitRule,
    subjectKey: string,
    nowMs = Date.now(),
  ): { allowed: boolean; retryAfterSeconds: number; remaining: number } {
    const compositeKey = `${rule.bucket}:${subjectKey}`;
    const cutoff = nowMs - rule.windowMs;
    const timestamps = (this.hits.get(compositeKey) ?? []).filter((t) => t > cutoff);

    if (timestamps.length >= rule.limit) {
      const oldest = timestamps[0] ?? nowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + rule.windowMs - nowMs) / 1000));
      this.hits.set(compositeKey, timestamps);
      return { allowed: false, retryAfterSeconds, remaining: 0 };
    }

    timestamps.push(nowMs);
    this.hits.set(compositeKey, timestamps);
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, rule.limit - timestamps.length),
    };
  }

  public assertAllowed(rule: RateLimitRule, subjectKey: string, nowMs = Date.now()): void {
    const res = this.check(rule, subjectKey, nowMs);
    if (!res.allowed) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.RATE_LIMITED,
        message: "Too many requests. Please try again shortly.",
        statusCode: 429,
        retryable: true,
        details: { retryAfterSeconds: res.retryAfterSeconds },
      });
    }
  }

  public reset(): void {
    this.hits.clear();
  }
}
