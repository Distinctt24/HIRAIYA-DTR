import type {
  AdminAuditRepository,
  AttendanceRepository,
  AuditLogRepository,
  CorrectionRepository,
  HolidayRepository,
  UserRepository,
  WriteLockManager,
} from "@hiraiya/core";
import {
  AttendanceDataService,
  CachedSheetsTransport,
  GoogleSheetsTransport,
  InProcessWriteLockManager,
  SheetsAdminAuditRepository,
  SheetsAttendanceRepository,
  SheetsAuditLogRepository,
  SheetsCorrectionRepository,
  SheetsHolidayRepository,
  SheetsUserRepository,
  parseGoogleSheetsConfig,
} from "@/lib/sheets";
import {
  FetchUpstashCommandClient,
  UpstashBotNonceReplayCache,
  UpstashOAuthStateNonceStore,
  UpstashRateLimiter,
  UpstashRedisWriteLockManager,
} from "@/lib/state/upstash-rest";
import { NonceReplayCache, type BotNonceReplayCacheLike } from "./bot-hmac";
import { parseAuthConfig, type AuthConfig } from "./config";
import { FetchDiscordOAuthClient, type DiscordOAuthClient } from "./discord-oauth";
import { SlidingWindowRateLimiter, type RateLimiterLike } from "./rate-limit";
import { OAuthStateNonceStore, type OAuthStateNonceStoreLike } from "./session";

export interface AppRuntime {
  readonly authConfig: AuthConfig;
  readonly discordOAuth: DiscordOAuthClient;
  readonly users: UserRepository;
  readonly attendance: AttendanceRepository;
  readonly corrections: CorrectionRepository;
  readonly auditLogs: AuditLogRepository;
  readonly adminAudit: AdminAuditRepository;
  readonly holidays: HolidayRepository;
  readonly locks: WriteLockManager;
  readonly dataService: AttendanceDataService;
  readonly nonceCache: BotNonceReplayCacheLike;
  readonly oauthStateStore: OAuthStateNonceStoreLike;
  readonly rateLimiter: RateLimiterLike;
  readonly nowIso: () => string;
  readonly nowMs: () => number;
}

let cachedRuntime: AppRuntime | null = null;
let testOverrideRuntime: AppRuntime | null = null;

export function setAppRuntimeForTests(runtime: AppRuntime | null): void {
  testOverrideRuntime = runtime;
}

export function getAppRuntime(): AppRuntime {
  if (testOverrideRuntime) return testOverrideRuntime;
  if (cachedRuntime) return cachedRuntime;

  const authConfig = parseAuthConfig();
  const sheetsConfig = parseGoogleSheetsConfig();
  const rawTransport = new GoogleSheetsTransport(sheetsConfig);
  const transport = new CachedSheetsTransport(rawTransport, {
    ttlMs: sheetsConfig.cacheTtlMs,
  });

  const users = new SheetsUserRepository(transport);
  const attendance = new SheetsAttendanceRepository(transport);
  const corrections = new SheetsCorrectionRepository(transport);
  const auditLogs = new SheetsAuditLogRepository(transport);
  const adminAudit = new SheetsAdminAuditRepository(transport);
  const holidays = new SheetsHolidayRepository(transport);

  let locks: WriteLockManager;
  let nonceCache: BotNonceReplayCacheLike;
  let oauthStateStore: OAuthStateNonceStoreLike;
  let rateLimiter: RateLimiterLike;

  if (sheetsConfig.coordinationMode === "upstash_redis" && sheetsConfig.upstashRedis) {
    const redisClient = new FetchUpstashCommandClient({
      restUrl: sheetsConfig.upstashRedis.restUrl,
      restToken: sheetsConfig.upstashRedis.restToken,
    });
    const ns = sheetsConfig.upstashRedis.namespace;
    locks = new UpstashRedisWriteLockManager(redisClient, ns, {
      writesEnabled: sheetsConfig.distributedWritesEnabled,
    });
    nonceCache = new UpstashBotNonceReplayCache(redisClient, ns);
    oauthStateStore = new UpstashOAuthStateNonceStore(redisClient, ns);
    rateLimiter = new UpstashRateLimiter(redisClient, ns);
  } else {
    locks = new InProcessWriteLockManager();
    nonceCache = new NonceReplayCache();
    oauthStateStore = new OAuthStateNonceStore();
    rateLimiter = new SlidingWindowRateLimiter();
  }

  const dataService = new AttendanceDataService({
    users,
    attendance,
    corrections,
    auditLogs,
    holidays,
    locks,
  });

  cachedRuntime = {
    authConfig,
    discordOAuth: new FetchDiscordOAuthClient(authConfig),
    users,
    attendance,
    corrections,
    auditLogs,
    adminAudit,
    holidays,
    locks,
    dataService,
    nonceCache,
    oauthStateStore,
    rateLimiter,
    nowIso: () => new Date().toISOString(),
    nowMs: () => Date.now(),
  };

  return cachedRuntime;
}
