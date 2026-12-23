import crypto from "node:crypto";
import { API_ERROR_CODES, type WriteLockManager } from "@hiraiya/core";
import type { BotNonceReplayCacheLike } from "@/lib/auth/bot-hmac";
import type { RateLimitRule, RateLimiterLike } from "@/lib/auth/rate-limit";
import type { OAuthStateNonceStoreLike } from "@/lib/auth/session";
import { SheetsDataError } from "@/lib/sheets/errors";

export interface UpstashRedisConfig {
  readonly restUrl: string;
  readonly restToken: string;
  readonly namespace: string;
  readonly timeoutMs?: number;
}

export interface UpstashCommandClient {
  execute<T = unknown>(command: readonly (string | number)[]): Promise<T>;
}

const COMPARE_AND_DELETE_LUA =
  'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end';

const ACQUIRE_SCOPED_LOCK_LUA =
  'if redis.call("exists", KEYS[2]) == 1 then return "GLOBAL_HELD" elseif redis.call("exists", KEYS[3]) == 1 then return "QUARANTINED" else return redis.call("set", KEYS[1], ARGV[1], "NX", "PX", ARGV[2]) end';

const ACQUIRE_GLOBAL_LOCK_LUA =
  'if redis.call("exists", KEYS[2]) == 1 then return "QUARANTINED" else return redis.call("set", KEYS[1], ARGV[1], "NX", "PX", ARGV[2]) end';

/**
 * Minimal, zero-dependency Upstash Redis REST client using native Node 24 `fetch`.
 *
 * Security & Reliability Guarantees:
 * - Server-side only; `restToken` is never logged or echoed in error messages.
 * - Bounded HTTP timeout via `AbortSignal.timeout`.
 * - Fails closed with `503 STORAGE_UNAVAILABLE` on any network, auth, or Redis error.
 */
export class FetchUpstashCommandClient implements UpstashCommandClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(
    config: Pick<UpstashRedisConfig, "restUrl" | "restToken" | "timeoutMs">,
    fetchImpl: typeof fetch = fetch,
  ) {
    this.baseUrl = config.restUrl.replace(/\/+$/, "");
    this.token = config.restToken;
    this.timeoutMs = config.timeoutMs ?? 4000;
    this.fetchImpl = fetchImpl;
  }

  public async execute<T = unknown>(command: readonly (string | number)[]): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.baseUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(command),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message: "Distributed coordination service is temporarily unavailable.",
        statusCode: 503,
        retryable: true,
      });
    }

    if (!response.ok) {
      let safeRedisError: string | null = null;
      try {
        const errJson = (await response.json()) as { error?: unknown };
        if (typeof errJson?.error === "string" && errJson.error.includes("BUSYGROUP")) {
          safeRedisError = "BUSYGROUP Consumer Group name already exists";
        }
      } catch {
        // Ignore unreadable error bodies
      }
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message: safeRedisError ?? "Distributed coordination service rejected the request.",
        statusCode: 503,
        retryable: response.status >= 500 || response.status === 429,
      });
    }

    let json: { result?: unknown; error?: unknown };
    try {
      json = (await response.json()) as { result?: unknown; error?: unknown };
    } catch {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message: "Distributed coordination service returned an unreadable response.",
        statusCode: 503,
        retryable: true,
      });
    }

    if (typeof json.error === "string" && json.error.length > 0) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message: "Distributed coordination command failed.",
        statusCode: 503,
        retryable: true,
      });
    }

    return json.result as T;
  }
}

function buildKey(namespace: string, ...segments: string[]): string {
  return `hiraiya:${namespace}:${segments.join(":")}`;
}

/**
 * Atomic cross-instance OAuth2 single-use state nonce store backed by Upstash Redis.
 * Uses `SET key 1 NX EX 600` so state replay across serverless lambdas is rejected atomically.
 */
export class UpstashOAuthStateNonceStore implements OAuthStateNonceStoreLike {
  constructor(
    private readonly client: UpstashCommandClient,
    private readonly namespace: string,
    private readonly ttlSeconds = 600,
  ) {}

  public async consumeOnce(state: string): Promise<boolean> {
    const key = buildKey(this.namespace, "oauth", "nonce", state);
    const result = await this.client.execute<string | null>([
      "SET",
      key,
      "1",
      "NX",
      "EX",
      this.ttlSeconds,
    ]);
    return result === "OK";
  }
}

/**
 * Atomic cross-instance Bot HMAC nonce replay cache backed by Upstash Redis.
 * Uses `SET key 1 NX EX 120` to prevent replayed bot requests across serverless instances.
 */
export class UpstashBotNonceReplayCache implements BotNonceReplayCacheLike {
  constructor(
    private readonly client: UpstashCommandClient,
    private readonly namespace: string,
    private readonly ttlSeconds = 120,
  ) {}

  public async recordAndCheckUnique(nonce: string): Promise<boolean> {
    const key = buildKey(this.namespace, "bot", "nonce", nonce);
    const result = await this.client.execute<string | null>([
      "SET",
      key,
      "1",
      "NX",
      "EX",
      this.ttlSeconds,
    ]);
    return result === "OK";
  }
}

/**
 * Atomic distributed fixed-window rate limiter backed by Upstash Redis.
 * Fails closed with `503 STORAGE_UNAVAILABLE` if Redis is unreachable.
 */
export class UpstashRateLimiter implements RateLimiterLike {
  constructor(
    private readonly client: UpstashCommandClient,
    private readonly namespace: string,
  ) {}

  public async check(
    rule: RateLimitRule,
    subjectKey: string,
    nowMs = Date.now(),
  ): Promise<{ allowed: boolean; retryAfterSeconds: number; remaining: number }> {
    const windowSlot = Math.floor(nowMs / rule.windowMs);
    const key = buildKey(this.namespace, "ratelimit", rule.bucket, subjectKey, String(windowSlot));
    const count = await this.client.execute<number>(["INCR", key]);
    if (count === 1) {
      await this.client.execute(["PEXPIRE", key, rule.windowMs]);
    }
    if (count > rule.limit) {
      const windowEndMs = (windowSlot + 1) * rule.windowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((windowEndMs - nowMs) / 1000));
      return { allowed: false, retryAfterSeconds, remaining: 0 };
    }
    return {
      allowed: true,
      retryAfterSeconds: 0,
      remaining: Math.max(0, rule.limit - count),
    };
  }

  public async assertAllowed(
    rule: RateLimitRule,
    subjectKey: string,
    nowMs = Date.now(),
  ): Promise<void> {
    const res = await this.check(rule, subjectKey, nowMs);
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
}

export interface UpstashWriteLockOptions {
  /**
   * Explicit fail-closed staging read-only guard.
   * When false (default in distributed mode), ALL write lock acquisitions are rejected
   * with `503 STORAGE_UNAVAILABLE` so prohibited distributed writes cannot execute.
   */
  readonly writesEnabled?: boolean;
  /** Lease duration in milliseconds (default 30_000ms). */
  readonly leaseMs?: number;
  /** Maximum time to wait when contending for a lock (default 8_000ms). */
  readonly acquireTimeoutMs?: number;
  /** Initial retry delay when contending (default 75ms). */
  readonly retryDelayMs?: number;
  /**
   * Durable quarantine TTL (seconds) recorded when an ambiguous/timeout failure occurs
   * so automatic takeover does not proceed after a short cooldown (default 3600s).
   */
  readonly ambiguousQuarantineSeconds?: number;
  readonly nowMs?: () => number;
  readonly sleepMs?: (ms: number) => Promise<void>;
}

function isDeterministicClientError(err: unknown): boolean {
  return (
    err instanceof SheetsDataError &&
    err.statusCode >= 400 &&
    err.statusCode < 500 &&
    !err.retryable
  );
}

/**
 * Distributed WriteLockManager backed by Upstash Redis REST API.
 *
 * IMPORTANT ARCHITECTURAL DISCLOSURE:
 * Google Sheets API v4 does not support server-side fencing tokens or ACID
 * transactions. A Redis mutex with expiring leases provides best-effort cross-instance
 * serialization combined with:
 * - Unique cryptographic owner tokens + atomic Lua compare-and-delete release
 *   (a stalled writer can never delete a successor's lock).
 * - Conservative ambiguous-write cooldown: if an operation fails with a 5xx/timeout/
 *   ambiguous error where a Google Sheets write may still be executing, the lock is
 *   NOT immediately released — its cooldown TTL is preserved/extended to discourage
 *   an immediate replacement writer from overlapping the in-flight request.
 * - Fail-closed on Redis outage or contention timeout (`503 STORAGE_UNAVAILABLE`).
 * - Defense-in-depth with Google Sheets persistent idempotency, WAL `Admin Audit Logs`,
 *   and SHA-256 optimistic concurrency.
 */
export class UpstashRedisWriteLockManager implements WriteLockManager {
  private readonly writesEnabled: boolean;
  private readonly leaseMs: number;
  private readonly acquireTimeoutMs: number;
  private readonly retryDelayMs: number;
  private readonly ambiguousQuarantineSeconds: number;
  private readonly nowMs: () => number;
  private readonly sleepMs: (ms: number) => Promise<void>;

  constructor(
    private readonly client: UpstashCommandClient,
    private readonly namespace: string,
    options: UpstashWriteLockOptions = {},
  ) {
    this.writesEnabled = options.writesEnabled ?? false;
    this.leaseMs = options.leaseMs ?? 30_000;
    this.acquireTimeoutMs = options.acquireTimeoutMs ?? 8_000;
    this.retryDelayMs = options.retryDelayMs ?? 75;
    this.ambiguousQuarantineSeconds = options.ambiguousQuarantineSeconds ?? 3600;
    this.nowMs = options.nowMs ?? (() => Date.now());
    this.sleepMs =
      options.sleepMs ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  private globalLockKey(): string {
    return buildKey(this.namespace, "lock", "global");
  }

  private quarantineKey(lockKey: string): string {
    return `${lockKey}:quarantine`;
  }

  private async acquireKey(key: string, checkGlobal: boolean): Promise<string> {
    if (!this.writesEnabled) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message:
          "Staging read-only safeguard is active: distributed write mutations are disabled in this environment.",
        statusCode: 503,
        retryable: false,
      });
    }

    const ownerToken = crypto.randomUUID();
    const deadline = this.nowMs() + this.acquireTimeoutMs;
    const qKey = this.quarantineKey(key);
    let delay = this.retryDelayMs;

    while (true) {
      // Atomic Lua check-and-acquire prevents TOCTOU races between global lock,
      // unresolved ambiguous-write quarantine, and scoped lock acquisition.
      const result = checkGlobal
        ? await this.client.execute<string | null>([
            "EVAL",
            ACQUIRE_SCOPED_LOCK_LUA,
            3,
            key,
            this.globalLockKey(),
            qKey,
            ownerToken,
            this.leaseMs,
          ])
        : await this.client.execute<string | null>([
            "EVAL",
            ACQUIRE_GLOBAL_LOCK_LUA,
            2,
            key,
            qKey,
            ownerToken,
            this.leaseMs,
          ]);

      if (result === "OK") {
        return ownerToken;
      }

      if (result === "QUARANTINED") {
        throw new SheetsDataError({
          code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
          message:
            "An earlier ambiguous write for this scope requires reconciliation before new mutations can proceed.",
          statusCode: 503,
          retryable: false,
        });
      }

      if (this.nowMs() >= deadline) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
          message:
            result === "GLOBAL_HELD"
              ? "Another global administrative update is in progress. Please retry shortly."
              : "Concurrent update in progress for this record. Please retry shortly.",
          statusCode: 503,
          retryable: true,
        });
      }

      await this.sleepMs(delay);
      delay = Math.min(delay * 2, 500);
    }
  }

  public async verifyOwnership(key: string, ownerToken: string): Promise<boolean> {
    const current = await this.client.execute<string | null>(["GET", key]);
    return current === ownerToken;
  }

  private async releaseIfOwned(key: string, ownerToken: string): Promise<boolean> {
    try {
      const deleted = await this.client.execute<number>([
        "EVAL",
        COMPARE_AND_DELETE_LUA,
        1,
        key,
        ownerToken,
      ]);
      return deleted === 1;
    } catch {
      return false;
    }
  }

  private async markAmbiguousQuarantine(key: string, ownerToken: string): Promise<void> {
    try {
      await this.client.execute([
        "SET",
        this.quarantineKey(key),
        ownerToken,
        "EX",
        this.ambiguousQuarantineSeconds,
      ]);
    } catch {
      // Best-effort quarantine marker if Redis is also unreachable
    }
  }

  private async runWithLock<T>(
    key: string,
    checkGlobal: boolean,
    operation: () => Promise<T>,
  ): Promise<T> {
    const ownerToken = await this.acquireKey(key, checkGlobal);
    let ambiguousFailure = false;

    try {
      return await operation();
    } catch (err) {
      if (!isDeterministicClientError(err)) {
        ambiguousFailure = true;
      }
      throw err;
    } finally {
      if (ambiguousFailure) {
        // Fail-closed recovery: quarantine this scope so a replacement writer cannot
        // silently take over after a short lease expires while an earlier Google Sheets
        // mutation may still be executing.
        await this.markAmbiguousQuarantine(key, ownerToken);
      }
      await this.releaseIfOwned(key, ownerToken);
    }
  }

  public async withInternLock<T>(internId: string, operation: () => Promise<T>): Promise<T> {
    const key = buildKey(this.namespace, "lock", "intern", internId);
    return this.runWithLock(key, true, operation);
  }

  public async withNamedLock<T>(lockName: string, operation: () => Promise<T>): Promise<T> {
    const key = buildKey(this.namespace, "lock", "named", lockName);
    return this.runWithLock(key, true, operation);
  }

  public async withGlobalLock<T>(operation: () => Promise<T>): Promise<T> {
    return this.runWithLock(this.globalLockKey(), false, operation);
  }
}
