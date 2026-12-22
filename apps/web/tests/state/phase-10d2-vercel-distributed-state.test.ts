import { describe, expect, it, vi } from "vitest";
import { API_ERROR_CODES, SHEET_TABS } from "@hiraiya/core";
import { RATE_LIMIT_RULES } from "@/lib/auth/rate-limit";
import { CachedSheetsTransport } from "@/lib/sheets/cache";
import { parseGoogleSheetsConfig } from "@/lib/sheets/config";
import { SheetsDataError } from "@/lib/sheets/errors";
import {
  FetchUpstashCommandClient,
  UpstashBotNonceReplayCache,
  UpstashOAuthStateNonceStore,
  UpstashRateLimiter,
  UpstashRedisWriteLockManager,
  type UpstashCommandClient,
} from "@/lib/state/upstash-rest";
import { FakeSheetsTransport } from "../helpers/fake-sheets-transport";

/**
 * In-memory fake Upstash REST command engine shared across multiple independent
 * simulated serverless instances to test true cross-instance behavior.
 */
class SharedFakeUpstashClient implements UpstashCommandClient {
  public readonly kv = new Map<string, { value: string; expiresAt: number | null }>();
  public available = true;
  public nowMs: () => number;

  constructor(nowMs: () => number = () => Date.now()) {
    this.nowMs = nowMs;
  }

  private getEntry(key: string): { value: string; expiresAt: number | null } | null {
    const entry = this.kv.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && entry.expiresAt <= this.nowMs()) {
      this.kv.delete(key);
      return null;
    }
    return entry;
  }

  public async execute<T = unknown>(command: readonly (string | number)[]): Promise<T> {
    if (!this.available) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message: "Distributed coordination service is temporarily unavailable.",
        statusCode: 503,
        retryable: true,
      });
    }

    const op = String(command[0]).toUpperCase();
    if (op === "GET") {
      const entry = this.getEntry(String(command[1]));
      return (entry ? entry.value : null) as T;
    }

    if (op === "SET") {
      const key = String(command[1]);
      const val = String(command[2]);
      const flags = command.slice(3).map((x) => String(x));
      const nx = flags.includes("NX");
      if (nx && this.getEntry(key) !== null) {
        return null as T;
      }
      let expiresAt: number | null = null;
      const exIdx = flags.indexOf("EX");
      if (exIdx >= 0) {
        expiresAt = this.nowMs() + Number(flags[exIdx + 1]) * 1000;
      }
      const pxIdx = flags.indexOf("PX");
      if (pxIdx >= 0) {
        expiresAt = this.nowMs() + Number(flags[pxIdx + 1]);
      }
      this.kv.set(key, { value: val, expiresAt });
      return "OK" as T;
    }

    if (op === "INCR") {
      const key = String(command[1]);
      const existing = this.getEntry(key);
      const next = (existing ? Number(existing.value) : 0) + 1;
      this.kv.set(key, { value: String(next), expiresAt: existing?.expiresAt ?? null });
      return next as T;
    }

    if (op === "PEXPIRE") {
      const key = String(command[1]);
      const ttlMs = Number(command[2]);
      const existing = this.getEntry(key);
      if (!existing) return 0 as T;
      existing.expiresAt = this.nowMs() + ttlMs;
      return 1 as T;
    }

    if (op === "EVAL") {
      const script = String(command[1]);
      const numKeys = Number(command[2]);
      const keys = command.slice(3, 3 + numKeys).map(String);
      const args = command.slice(3 + numKeys).map(String);

      // Compare-and-delete release
      if (script.includes("del")) {
        const existing = this.getEntry(keys[0]!);
        if (!existing || existing.value !== args[0]) return 0 as T;
        this.kv.delete(keys[0]!);
        return 1 as T;
      }

      // Atomic scoped lock acquisition (checks global + quarantine + NX)
      if (script.includes("GLOBAL_HELD")) {
        if (this.getEntry(keys[1]!) !== null) return "GLOBAL_HELD" as T;
        if (this.getEntry(keys[2]!) !== null) return "QUARANTINED" as T;
        if (this.getEntry(keys[0]!) !== null) return null as T;
        this.kv.set(keys[0]!, { value: args[0]!, expiresAt: this.nowMs() + Number(args[1]) });
        return "OK" as T;
      }

      // Atomic global lock acquisition (checks quarantine + NX)
      if (script.includes("QUARANTINED")) {
        if (this.getEntry(keys[1]!) !== null) return "QUARANTINED" as T;
        if (this.getEntry(keys[0]!) !== null) return null as T;
        this.kv.set(keys[0]!, { value: args[0]!, expiresAt: this.nowMs() + Number(args[1]) });
        return "OK" as T;
      }
    }

    throw new Error(`Unsupported fake Redis command: ${op}`);
  }
}

describe("Phase 10D.2 — Vercel Serverless Distributed State, Lock Safety & Cohort Quota", () => {
  const baseSheetsEnv = {
    GOOGLE_SHEETS_SPREADSHEET_ID: "1SyntheticTestSpreadsheetIdExample1234567890",
    GOOGLE_SERVICE_ACCOUNT_EMAIL: "svc@hiraiya.iam.gserviceaccount.com",
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY:
      "-----BEGIN PRIVATE KEY-----\\nFAKE_KEY_BODY_1234567890\\n-----END PRIVATE KEY-----",
  };

  it("enforces strict WRITER_COORDINATION_MODE, staging/production isolation, and fail-closed default read-only writes", () => {
    // 1. Default single_instance mode preserves local dev compatibility
    const localCfg = parseGoogleSheetsConfig(baseSheetsEnv);
    expect(localCfg.coordinationMode).toBe("single_instance");
    expect(localCfg.singleInstanceWriterMode).toBe(true);
    expect(localCfg.distributedWritesEnabled).toBe(true);
    expect(localCfg.cacheTtlMs).toBe(5000);
    expect(localCfg.upstashRedis).toBeNull();

    // 2. Valid upstash_redis staging mode defaults to DISTRIBUTED_WRITES_ENABLED=false (fail-closed)
    const stagingCfg = parseGoogleSheetsConfig({
      ...baseSheetsEnv,
      HIRAIYA_ENVIRONMENT: "preview",
      WRITER_COORDINATION_MODE: "upstash_redis",
      SINGLE_INSTANCE_WRITER_MODE: "false",
      UPSTASH_REDIS_REST_URL: "https://us1-hiraiya.upstash.io",
      UPSTASH_REDIS_REST_TOKEN: "upstash-token-secret-1234567890",
      REDIS_KEY_NAMESPACE: "preview",
    });
    expect(stagingCfg.coordinationMode).toBe("upstash_redis");
    expect(stagingCfg.singleInstanceWriterMode).toBe(false);
    expect(stagingCfg.distributedWritesEnabled).toBe(false);
    expect(stagingCfg.cacheTtlMs).toBe(0);
    expect(stagingCfg.upstashRedis?.namespace).toBe("preview");

    // 3. Rejects non-production environment attempting to use production Redis namespace
    expect(() =>
      parseGoogleSheetsConfig({
        ...baseSheetsEnv,
        HIRAIYA_ENVIRONMENT: "preview",
        WRITER_COORDINATION_MODE: "upstash_redis",
        SINGLE_INSTANCE_WRITER_MODE: "false",
        UPSTASH_REDIS_REST_URL: "https://us1-hiraiya.upstash.io",
        UPSTASH_REDIS_REST_TOKEN: "upstash-token-secret-1234567890",
        REDIS_KEY_NAMESPACE: "production",
      }),
    ).toThrow(/isolation violation/i);

    // 4. Rejects official production reporting in a non-production Redis namespace
    expect(() =>
      parseGoogleSheetsConfig({
        ...baseSheetsEnv,
        HIRAIYA_ENVIRONMENT: "preview",
        HIRAIYA_OFFICIAL_PRODUCTION_REPORTING: "APPROVED",
        WRITER_COORDINATION_MODE: "upstash_redis",
        SINGLE_INSTANCE_WRITER_MODE: "false",
        UPSTASH_REDIS_REST_URL: "https://us1-hiraiya.upstash.io",
        UPSTASH_REDIS_REST_TOKEN: "upstash-token-secret-1234567890",
        REDIS_KEY_NAMESPACE: "preview",
      }),
    ).toThrow(/official production reporting/i);

    // 5. Rejects falsely declaring SINGLE_INSTANCE_WRITER_MODE=true in upstash_redis mode
    expect(() =>
      parseGoogleSheetsConfig({
        ...baseSheetsEnv,
        HIRAIYA_ENVIRONMENT: "production",
        WRITER_COORDINATION_MODE: "upstash_redis",
        SINGLE_INSTANCE_WRITER_MODE: "true",
        UPSTASH_REDIS_REST_URL: "https://us1-hiraiya.upstash.io",
        UPSTASH_REDIS_REST_TOKEN: "upstash-token-secret-1234567890",
      }),
    ).toThrow(/SINGLE_INSTANCE_WRITER_MODE=false/i);

    // 6. Rejects missing Upstash credentials & rejects SHEETS_CACHE_TTL_MS > 0
    expect(() =>
      parseGoogleSheetsConfig({
        ...baseSheetsEnv,
        WRITER_COORDINATION_MODE: "upstash_redis",
        SINGLE_INSTANCE_WRITER_MODE: "false",
      }),
    ).toThrow(/UPSTASH_REDIS_REST_URL/i);

    expect(() =>
      parseGoogleSheetsConfig({
        ...baseSheetsEnv,
        HIRAIYA_ENVIRONMENT: "production",
        WRITER_COORDINATION_MODE: "upstash_redis",
        SINGLE_INSTANCE_WRITER_MODE: "false",
        UPSTASH_REDIS_REST_URL: "https://us1-hiraiya.upstash.io",
        UPSTASH_REDIS_REST_TOKEN: "upstash-token-secret-1234567890",
        SHEETS_CACHE_TTL_MS: "5000",
      }),
    ).toThrow(/forbidden in upstash_redis/i);
  });

  it("enforces fail-closed staging read-only guard on all lock scopes when writesEnabled=false", async () => {
    const sharedRedis = new SharedFakeUpstashClient();
    const readOnlyLocks = new UpstashRedisWriteLockManager(sharedRedis, "preview", {
      writesEnabled: false,
    });

    let executed = false;
    const op = async () => {
      executed = true;
      return "should-never-run";
    };

    await expect(readOnlyLocks.withInternLock("INT-001", op)).rejects.toMatchObject({
      statusCode: 503,
      retryable: false,
    });
    await expect(readOnlyLocks.withNamedLock("tab:interns", op)).rejects.toMatchObject({
      statusCode: 503,
      retryable: false,
    });
    await expect(readOnlyLocks.withGlobalLock(op)).rejects.toMatchObject({
      statusCode: 503,
      retryable: false,
    });
    expect(executed).toBe(false);
    expect(sharedRedis.kv.size).toBe(0);
  });

  it("enforces atomic OAuth2 state replay, Bot HMAC replay, distributed rate limiting, and fail-closed Redis outage across two instances", async () => {
    const sharedRedis = new SharedFakeUpstashClient();

    const oauthA = new UpstashOAuthStateNonceStore(sharedRedis, "preview");
    const oauthB = new UpstashOAuthStateNonceStore(sharedRedis, "preview");
    expect(await oauthA.consumeOnce("state-xyz")).toBe(true);
    expect(await oauthB.consumeOnce("state-xyz")).toBe(false);

    // Namespace isolation
    const oauthProd = new UpstashOAuthStateNonceStore(sharedRedis, "production");
    expect(await oauthProd.consumeOnce("state-xyz")).toBe(true);

    const botNonceA = new UpstashBotNonceReplayCache(sharedRedis, "production");
    const botNonceB = new UpstashBotNonceReplayCache(sharedRedis, "production");
    expect(await botNonceA.recordAndCheckUnique("nonce-1")).toBe(true);
    expect(await botNonceB.recordAndCheckUnique("nonce-1")).toBe(false);

    // Distributed rate limiter counts across instances A and B
    const rlA = new UpstashRateLimiter(sharedRedis, "production");
    const rlB = new UpstashRateLimiter(sharedRedis, "production");
    const tightRule = { bucket: "test_bucket", limit: 2, windowMs: 60_000 };
    await rlA.assertAllowed(tightRule, "INT-001", 1_000_000);
    await rlB.assertAllowed(tightRule, "INT-001", 1_000_100);
    await expect(rlA.assertAllowed(tightRule, "INT-001", 1_000_200)).rejects.toThrow(
      /Too many requests/i,
    );

    // Redis outage fails closed with 503 STORAGE_UNAVAILABLE
    sharedRedis.available = false;
    await expect(oauthA.consumeOnce("state-new")).rejects.toMatchObject({ statusCode: 503 });
    await expect(botNonceA.recordAndCheckUnique("nonce-new")).rejects.toMatchObject({
      statusCode: 503,
    });
    await expect(rlA.assertAllowed(RATE_LIMIT_RULES.WEB_READ, "INT-001")).rejects.toMatchObject({
      statusCode: 503,
    });

    // FetchUpstashCommandClient redacts restToken on network failure
    const failingFetch = vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED"));
    const fetchClient = new FetchUpstashCommandClient(
      { restUrl: "https://us1.upstash.io", restToken: "SUPER_SECRET_UPSTASH_TOKEN_999" },
      failingFetch,
    );
    try {
      await fetchClient.execute(["PING"]);
      expect.unreachable("Should have thrown 503");
    } catch (err) {
      expect(String(err)).not.toContain("SUPER_SECRET_UPSTASH_TOKEN_999");
    }
  });

  it("quarantines unresolved ambiguous writes against automatic takeover, enforces atomic global lock, and protects owner tokens on lease expiry", async () => {
    let clock = 10_000;
    const sharedRedis = new SharedFakeUpstashClient(() => clock);
    const noopSleep = async (ms: number) => {
      clock += ms;
    };

    const lockA = new UpstashRedisWriteLockManager(sharedRedis, "staging", {
      writesEnabled: true,
      leaseMs: 5_000,
      acquireTimeoutMs: 500,
      retryDelayMs: 50,
      ambiguousQuarantineSeconds: 3600,
      nowMs: () => clock,
      sleepMs: noopSleep,
    });
    const lockB = new UpstashRedisWriteLockManager(sharedRedis, "staging", {
      writesEnabled: true,
      leaseMs: 5_000,
      acquireTimeoutMs: 500,
      retryDelayMs: 50,
      ambiguousQuarantineSeconds: 3600,
      nowMs: () => clock,
      sleepMs: noopSleep,
    });

    // 1. Ambiguous 503 failure records quarantine key preventing automatic takeover even after lease TTL
    await expect(
      lockA.withInternLock("INT-001", async () => {
        throw new SheetsDataError({
          code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
          message: "Google Sheets write timed out (ambiguous outcome)",
          statusCode: 503,
          retryable: true,
        });
      }),
    ).rejects.toMatchObject({ statusCode: 503 });

    // Even after 60 seconds (well past 5s lease), Instance B is STILL blocked by quarantine
    clock += 60_000;
    await expect(lockB.withInternLock("INT-001", async () => "overlap")).rejects.toThrow(
      /requires reconciliation/i,
    );

    // 2. Deterministic 400 validation error releases cleanly without quarantining
    await expect(
      lockA.withInternLock("INT-002", async () => {
        throw new SheetsDataError({
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: "Invalid timestamp",
          statusCode: 400,
          retryable: false,
        });
      }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(await lockB.withInternLock("INT-002", async () => "ok")).toBe("ok");

    // 3. Stale writer whose lease expired cannot delete successor's lock
    let releaseA!: () => void;
    const holdA = new Promise<void>((r) => {
      releaseA = r;
    });
    const runA = lockA.withInternLock("INT-003", async () => {
      await holdA;
      return "stale-done";
    });
    await Promise.resolve();
    clock += 6_000;
    const runB = lockB.withInternLock("INT-003", async () => {
      releaseA();
      await runA;
      const currentOwner = await sharedRedis.execute<string | null>([
        "GET",
        "hiraiya:staging:lock:intern:INT-003",
      ]);
      expect(currentOwner).not.toBeNull();
      return "b-winner";
    });
    expect(await runB).toBe("b-winner");
  });

  it("prevents stale cross-instance reads with ttlMs=0 while retaining in-flight coalescing under 14-intern simultaneous burst", async () => {
    const rawTransport = new FakeSheetsTransport({ latencyMs: 10 });
    let underlyingReads = 0;
    const origGet = rawTransport.getValues.bind(rawTransport);
    rawTransport.getValues = async (range: string) => {
      underlyingReads++;
      return origGet(range);
    };

    const serverlessCache = new CachedSheetsTransport(rawTransport, { ttlMs: 0 });
    const burst = await Promise.all(
      Array.from({ length: 14 }, () => serverlessCache.getValues(`${SHEET_TABS.HOLIDAYS}!A1:F`)),
    );
    expect(burst).toHaveLength(14);
    expect(underlyingReads).toBe(1);

    await serverlessCache.getValues(`${SHEET_TABS.HOLIDAYS}!A1:F`);
    expect(underlyingReads).toBe(2);
  });
});
