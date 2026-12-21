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
import { NonceReplayCache } from "./bot-hmac";
import { parseAuthConfig, type AuthConfig } from "./config";
import { FetchDiscordOAuthClient, type DiscordOAuthClient } from "./discord-oauth";
import { SlidingWindowRateLimiter } from "./rate-limit";
import { OAuthStateNonceStore } from "./session";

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
  readonly nonceCache: NonceReplayCache;
  readonly oauthStateStore: OAuthStateNonceStore;
  readonly rateLimiter: SlidingWindowRateLimiter;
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
  const transport = new GoogleSheetsTransport(sheetsConfig);

  const users = new SheetsUserRepository(transport);
  const attendance = new SheetsAttendanceRepository(transport);
  const corrections = new SheetsCorrectionRepository(transport);
  const auditLogs = new SheetsAuditLogRepository(transport);
  const adminAudit = new SheetsAdminAuditRepository(transport);
  const holidays = new SheetsHolidayRepository(transport);
  const locks = new InProcessWriteLockManager();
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
    nonceCache: new NonceReplayCache(),
    oauthStateStore: new OAuthStateNonceStore(),
    rateLimiter: new SlidingWindowRateLimiter(),
    nowIso: () => new Date().toISOString(),
    nowMs: () => Date.now(),
  };

  return cachedRuntime;
}
