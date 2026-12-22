import type { InternProfile } from "@hiraiya/core";
import {
  BOT_NONCE_HEADER,
  BOT_SIGNATURE_HEADER,
  BOT_TIMESTAMP_HEADER,
  BOT_VERSION_HEADER,
  CSRF_HEADER_NAME,
  CSRF_HEADER_VALUE,
  IDEMPOTENCY_KEY_HEADER,
  NonceReplayCache,
  OAuthStateNonceStore,
  SESSION_COOKIE_NAME,
  SlidingWindowRateLimiter,
  setAppRuntimeForTests,
  signBotRequest,
  signSessionToken,
  type AppRuntime,
  type AuthConfig,
  type DiscordOAuthClient,
  type DiscordUserIdentity,
} from "@/lib/auth";
import {
  AttendanceDataService,
  InProcessWriteLockManager,
  SheetsAdminAuditRepository,
  SheetsAttendanceRepository,
  SheetsAuditLogRepository,
  SheetsCorrectionRepository,
  SheetsHolidayRepository,
  SheetsUserRepository,
} from "@/lib/sheets";
import { FakeSheetsTransport } from "./fake-sheets-transport";

export const TEST_AUTH_CONFIG: AuthConfig = {
  nodeEnv: "test",
  appBaseUrl: "http://localhost:3000",
  appOrigin: "http://localhost:3000",
  trustedCsrfOrigins: ["http://localhost:3000"],
  sessionSecret: "test-session-secret-32-chars-minimum-0001",
  botApiSharedSecret: "test-bot-hmac-secret-32-chars-minimum-002",
  discordClientId: "test-discord-client-id",
  discordClientSecret: "test-discord-client-secret",
  discordRedirectUri: "http://localhost:3000/api/auth/discord/callback",
  discordGuildId: null,
  discordInternRoleIds: [],
  trustedProxyCount: 0,
  secureCookies: false,
};

export class MockDiscordOAuthClient implements DiscordOAuthClient {
  public nextUser: DiscordUserIdentity | Error = { id: "D-INT-1", username: "intern1" };

  public buildAuthorizeUrl(params: { state: string; codeVerifier: string }): string {
    return `https://discord.com/oauth2/authorize?client_id=test&state=${params.state}&code_challenge_method=S256&len=${params.codeVerifier.length}`;
  }

  public async exchangeCodeForUser(): Promise<DiscordUserIdentity> {
    if (this.nextUser instanceof Error) {
      throw this.nextUser;
    }
    return this.nextUser;
  }
}

export interface TestHarness {
  runtime: AppRuntime;
  transport: FakeSheetsTransport;
  oauth: MockDiscordOAuthClient;
  clockMs: { value: number };
  mintSessionCookie: (internId: string, discordUserId: string, iatSec?: number) => Promise<string>;
  buildBotRequest: (params: {
    method: "GET" | "POST";
    url: string;
    body?: string;
    nonce?: string;
    timestampSec?: number;
    idempotencyKey?: string;
    secret?: string;
  }) => Request;
  browserHeaders: (cookie: string, includeCsrf?: boolean) => Record<string, string>;
}

export async function setupTestHarness(): Promise<TestHarness> {
  const transport = new FakeSheetsTransport();
  const oauth = new MockDiscordOAuthClient();
  const clockMs = { value: Date.parse("2027-01-18T08:00:00+08:00") };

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

  const baseProfile = {
    school: "Sample University",
    course: "BS Computer Science",
    team: "Takumi",
    requiredMinutes: 29160,
    startDate: "2027-01-04",
    createdAt: "2027-01-04T08:00:00+08:00",
    updatedAt: "2027-01-04T08:00:00+08:00",
  };

  const seedUsers: InternProfile[] = [
    {
      ...baseProfile,
      internId: "INT-001",
      discordUserId: "D-INT-1",
      fullName: "Intern One",
      role: "INTERN",
      canEditAttendance: false,
      supervisorId: "SUP-001",
      supervisorName: "John Emmanuel Cruz",
      status: "ACTIVE",
    },
    {
      ...baseProfile,
      internId: "INT-002",
      discordUserId: "D-INT-2",
      fullName: "Intern Two",
      role: "INTERN",
      canEditAttendance: false,
      supervisorId: "SUP-002",
      supervisorName: "Jazer Salazar",
      status: "ACTIVE",
    },
    {
      ...baseProfile,
      internId: "INT-DISABLED",
      discordUserId: "D-DISABLED",
      fullName: "Disabled Intern",
      role: "INTERN",
      canEditAttendance: false,
      supervisorId: "SUP-001",
      supervisorName: "John Emmanuel Cruz",
      status: "INACTIVE",
    },
    {
      ...baseProfile,
      internId: "SUP-001",
      discordUserId: "D-SUP-1",
      fullName: "John Emmanuel Cruz",
      role: "SUPERVISOR",
      canEditAttendance: true,
      supervisorName: "",
      status: "ACTIVE",
    },
    {
      ...baseProfile,
      internId: "SUP-002",
      discordUserId: "D-SUP-2",
      fullName: "Jazer Salazar",
      role: "SUPERVISOR",
      canEditAttendance: true,
      supervisorName: "",
      status: "ACTIVE",
    },
    {
      ...baseProfile,
      internId: "ADM-001",
      discordUserId: "D-ADM-1",
      fullName: "Admin Only",
      role: "ADMIN",
      canEditAttendance: false,
      supervisorName: "",
      status: "ACTIVE",
    },
    {
      ...baseProfile,
      internId: "ADM-SUP",
      discordUserId: "D-ADM-SUP",
      fullName: "Admin With Supervisor Authority",
      role: "ADMIN",
      canEditAttendance: true,
      supervisorName: "",
      status: "ACTIVE",
    },
  ];

  for (const u of seedUsers) {
    await users.upsertUser(u);
  }

  const runtime: AppRuntime = {
    authConfig: TEST_AUTH_CONFIG,
    discordOAuth: oauth,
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
    nowIso: () => new Date(clockMs.value).toISOString().replace("Z", "+00:00"),
    nowMs: () => clockMs.value,
  };

  setAppRuntimeForTests(runtime);

  return {
    runtime,
    transport,
    oauth,
    clockMs,
    async mintSessionCookie(internId, discordUserId, iatSec) {
      const token = await signSessionToken(
        { sub: internId, discordUserId },
        TEST_AUTH_CONFIG.sessionSecret,
        iatSec ?? Math.floor(clockMs.value / 1000),
      );
      return `${SESSION_COOKIE_NAME}=${token}`;
    },
    buildBotRequest({ method, url, body = "", nonce, timestampSec, idempotencyKey, secret }) {
      const ts = String(timestampSec ?? Math.floor(clockMs.value / 1000));
      const reqNonce = nonce ?? `nonce-${Math.random().toString(36).slice(2, 14)}`;
      const urlObj = new URL(url);
      const sig = signBotRequest({
        method,
        pathname: urlObj.pathname,
        search: urlObj.search,
        timestamp: ts,
        nonce: reqNonce,
        idempotencyKey,
        rawBody: body,
        secret: secret ?? TEST_AUTH_CONFIG.botApiSharedSecret,
      });

      const headers: Record<string, string> = {
        [BOT_VERSION_HEADER]: "v1",
        [BOT_TIMESTAMP_HEADER]: ts,
        [BOT_NONCE_HEADER]: reqNonce,
        [BOT_SIGNATURE_HEADER]: sig,
      };
      if (idempotencyKey) headers[IDEMPOTENCY_KEY_HEADER] = idempotencyKey;
      if (method === "POST") headers["content-type"] = "application/json";

      return new Request(url, {
        method,
        headers,
        ...(method === "POST" ? { body } : {}),
      });
    },
    browserHeaders(cookie, includeCsrf = true) {
      return {
        cookie,
        ...(includeCsrf
          ? {
              origin: TEST_AUTH_CONFIG.appOrigin,
              [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
              "content-type": "application/json",
            }
          : {}),
      };
    },
  };
}
