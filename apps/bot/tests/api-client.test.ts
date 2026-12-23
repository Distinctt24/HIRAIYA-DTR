import { describe, expect, it, vi } from "vitest";
import {
  API_ERROR_CODES,
  BOT_AUTH_HEADERS,
  BOT_SIGNATURE_VERSION,
  buildCanonicalBotSigningStringV1,
  canonicalizeQueryString,
} from "@hiraiya/core";
import {
  BotApiError,
  HttpSharedAttendanceApiClient,
  VERCEL_PROTECTION_BYPASS_HEADER,
  sha256Hex,
  signBotRequestV1,
} from "../src/api/client";
import {
  AUTHORIZED_VERCEL_BYPASS_ORIGINS,
  parseBotEnv,
  redactBotSecrets,
} from "../src/config/env";

const TEST_SECRET = "test-shared-hmac-secret-32-chars-minimum-99";
const TEST_BYPASS_SECRET = "test-vercel-bypass-secret-32-chars";
const AUTHORIZED_STAGING_ORIGIN = AUTHORIZED_VERCEL_BYPASS_ORIGINS[0];

describe("Bot API Client & Shared v1 Canonical Signing Protocol (Offline)", () => {
  it("produces deterministic canonical strings and shared v1 HMAC test vectors across query orderings and repeated params", () => {
    // Query canonicalization: order-independent, handles repeated keys & URL encoding
    expect(canonicalizeQueryString("")).toBe("");
    expect(canonicalizeQueryString("?b=2&a=1&b=1")).toBe("a=1&b=1&b=2");
    expect(canonicalizeQueryString("discordUserId=123&tag=a%20b")).toBe(
      "discordUserId=123&tag=a%20b",
    );

    const canonical = buildCanonicalBotSigningStringV1({
      version: "v1",
      method: "post",
      pathname: "/api/bot/time-in",
      search: "",
      timestamp: "1799999000",
      nonce: "fixed-nonce-0001",
      idempotencyKey: "discord:1234567890",
      bodySha256Hex: sha256Hex('{"discordUserId":"D-1"}'),
    });

    expect(canonical.split("\n")).toHaveLength(8);
    expect(canonical.startsWith("v1\nPOST\n/api/bot/time-in\n\n1799999000\nfixed-nonce-0001\ndiscord:1234567890\n")).toBe(
      true,
    );

    const sig1 = signBotRequestV1({
      method: "POST",
      pathname: "/api/bot/time-in",
      timestamp: "1799999000",
      nonce: "fixed-nonce-0001",
      idempotencyKey: "discord:1234567890",
      rawBody: '{"discordUserId":"D-1"}',
      secret: TEST_SECRET,
    });

    // Tampering with idempotency key, query param, or body produces a different signature
    const sigTamperedIdem = signBotRequestV1({
      method: "POST",
      pathname: "/api/bot/time-in",
      timestamp: "1799999000",
      nonce: "fixed-nonce-0001",
      idempotencyKey: "discord:9999999999",
      rawBody: '{"discordUserId":"D-1"}',
      secret: TEST_SECRET,
    });
    const sigTamperedQuery = signBotRequestV1({
      method: "POST",
      pathname: "/api/bot/time-in",
      search: "?x=1",
      timestamp: "1799999000",
      nonce: "fixed-nonce-0001",
      idempotencyKey: "discord:1234567890",
      rawBody: '{"discordUserId":"D-1"}',
      secret: TEST_SECRET,
    });
    const sigTamperedBody = signBotRequestV1({
      method: "POST",
      pathname: "/api/bot/time-in",
      timestamp: "1799999000",
      nonce: "fixed-nonce-0001",
      idempotencyKey: "discord:1234567890",
      rawBody: '{"discordUserId":"D-2"}',
      secret: TEST_SECRET,
    });

    expect(sig1).not.toBe(sigTamperedIdem);
    expect(sig1).not.toBe(sigTamperedQuery);
    expect(sig1).not.toBe(sigTamperedBody);
  });

  it("generates a fresh nonce & signature per retry while preserving the exact X-Idempotency-Key and honoring 429 Retry-After", async () => {
    const observedHeaders: Record<string, string>[] = [];
    const delays: number[] = [];
    let attempt = 0;

    const fakeFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      attempt += 1;
      observedHeaders.push({ ...(init?.headers as Record<string, string>) });

      if (attempt === 1) {
        return new Response(
          JSON.stringify({ ok: false, error: { code: "RATE_LIMITED", message: "Slow down" } }),
          { status: 429, headers: { "retry-after": "1", "content-type": "application/json" } },
        );
      }

      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            session: {
              sessionId: "SES-1",
              internId: "INT-001",
              attendanceDate: "2027-01-18",
              startTimestamp: "2027-01-18T08:00:00+08:00",
              endTimestamp: null,
              durationMinutes: null,
              source: "DISCORD",
              status: "ACTIVE",
              remarks: "",
              idempotencyKey: "discord:inter-1",
              originalStartTimestamp: "2027-01-18T08:00:00+08:00",
              originalEndTimestamp: null,
              createdAt: "2027-01-18T08:00:00+08:00",
              updatedAt: "2027-01-18T08:00:00+08:00",
            },
            idempotentReplay: false,
            requiresSupervisorApproval: false,
          },
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    let nonceCounter = 0;
    const client = new HttpSharedAttendanceApiClient({
      baseUrl: "http://127.0.0.1:3000",
      sharedSecret: TEST_SECRET,
      maxRetries: 2,
      fetchImpl: fakeFetch,
      sleep: async (ms) => {
        delays.push(ms);
      },
      nowMs: () => 1799999000 * 1000,
      generateNonce: () => `nonce-attempt-${++nonceCounter}`,
    });

    const result = await client.timeIn({
      discordUserId: "D-INT-1",
      idempotencyKey: "discord:inter-1",
    });

    expect(result.session.sessionId).toBe("SES-1");
    expect(observedHeaders).toHaveLength(2);
    expect(delays).toEqual([1000]);

    // Same idempotency key & version, DIFFERENT nonces & signatures!
    expect(observedHeaders[0]?.[BOT_AUTH_HEADERS.VERSION]).toBe(BOT_SIGNATURE_VERSION);
    expect(observedHeaders[0]?.[BOT_AUTH_HEADERS.IDEMPOTENCY_KEY]).toBe("discord:inter-1");
    expect(observedHeaders[1]?.[BOT_AUTH_HEADERS.IDEMPOTENCY_KEY]).toBe("discord:inter-1");
    expect(observedHeaders[0]?.[BOT_AUTH_HEADERS.NONCE]).not.toBe(
      observedHeaders[1]?.[BOT_AUTH_HEADERS.NONCE],
    );
    expect(observedHeaders[0]?.[BOT_AUTH_HEADERS.SIGNATURE]).not.toBe(
      observedHeaders[1]?.[BOT_AUTH_HEADERS.SIGNATURE],
    );
  });

  it("fails fast on permanent 4xx errors, handles retry exhaustion, malformed responses, timeouts, and redacts secrets", async () => {
    // Permanent 409 error -> 1 attempt only (no blind retries)
    const permFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            ok: false,
            error: {
              code: API_ERROR_CODES.DUPLICATE_TIME_IN,
              message: `Duplicate with leaked ${TEST_SECRET}`,
            },
          }),
          { status: 409, headers: { "content-type": "application/json" } },
        ),
    ) as unknown as typeof fetch;

    const client1 = new HttpSharedAttendanceApiClient({
      baseUrl: "http://127.0.0.1:3000",
      sharedSecret: TEST_SECRET,
      maxRetries: 2,
      fetchImpl: permFetch,
      sleep: async () => {},
    });

    let caught: unknown;
    try {
      await client1.timeIn({ discordUserId: "D-1", idempotencyKey: "discord:dup" });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(BotApiError);
    expect((caught as BotApiError).code).toBe(API_ERROR_CODES.DUPLICATE_TIME_IN);
    expect((caught as BotApiError).message).not.toContain(TEST_SECRET);
    expect(permFetch).toHaveBeenCalledTimes(1);

    // Malformed non-JSON response on 502 -> retries then exhausts
    const badFetch = vi.fn(async () => new Response("<html>bad gateway</html>", { status: 502 })) as unknown as typeof fetch;
    const client2 = new HttpSharedAttendanceApiClient({
      baseUrl: "http://127.0.0.1:3000",
      sharedSecret: TEST_SECRET,
      maxRetries: 1,
      fetchImpl: badFetch,
      sleep: async () => {},
    });
    await expect(client2.getProgress("D-1")).rejects.toMatchObject({
      code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
    });
    expect(badFetch).toHaveBeenCalledTimes(2);

    // Timeout error
    const timeoutFetch = vi.fn(async () => {
      const err = new Error("The operation timed out");
      err.name = "TimeoutError";
      throw err;
    }) as unknown as typeof fetch;
    const client3 = new HttpSharedAttendanceApiClient({
      baseUrl: "http://127.0.0.1:3000",
      sharedSecret: TEST_SECRET,
      maxRetries: 0,
      fetchImpl: timeoutFetch,
      sleep: async () => {},
    });
    await expect(client3.getProgress("D-1")).rejects.toMatchObject({
      code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
      statusCode: 503,
    });
  });

  it("sends x-vercel-protection-bypass only for the authorized HTTPS staging origin with manual redirects, and omits it when absent", async () => {
    const capturedCalls: Array<{ url: string; init?: RequestInit }> = [];
    const okFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      capturedCalls.push({ url: String(url), init });
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            internId: "INT-DISC-001",
            fullName: "Discord Test Intern",
            activeSession: null,
            progress: null,
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const stagingClient = new HttpSharedAttendanceApiClient({
      baseUrl: AUTHORIZED_STAGING_ORIGIN,
      sharedSecret: TEST_SECRET,
      vercelProtectionBypassSecret: TEST_BYPASS_SECRET,
      fetchImpl: okFetch,
      sleep: async () => {},
    });

    const progress = await stagingClient.getProgress("123456789012345678");
    expect(progress.internId).toBe("INT-DISC-001");
    expect(capturedCalls).toHaveLength(1);
    expect(capturedCalls[0]?.url).toBe(
      `${AUTHORIZED_STAGING_ORIGIN}/api/bot/progress?discordUserId=123456789012345678`,
    );
    expect(capturedCalls[0]?.url).not.toContain(TEST_BYPASS_SECRET);
    expect(capturedCalls[0]?.url).not.toContain("x-vercel-protection-bypass");
    expect(capturedCalls[0]?.init?.redirect).toBe("manual");
    const stagingHeaders = capturedCalls[0]?.init?.headers as Record<string, string>;
    expect(stagingHeaders[VERCEL_PROTECTION_BYPASS_HEADER]).toBe(TEST_BYPASS_SECRET);
    expect(stagingHeaders[BOT_AUTH_HEADERS.VERSION]).toBe(BOT_SIGNATURE_VERSION);
    expect(stagingHeaders[BOT_AUTH_HEADERS.SIGNATURE]).toMatch(/^[a-f0-9]{64}$/);

    // Local development without bypass secret: no bypass header sent, redirect still manual
    const localClient = new HttpSharedAttendanceApiClient({
      baseUrl: "http://127.0.0.1:3000",
      sharedSecret: TEST_SECRET,
      fetchImpl: okFetch,
      sleep: async () => {},
    });
    await localClient.getProgress("123456789012345678");
    expect(capturedCalls).toHaveLength(2);
    expect(capturedCalls[1]?.init?.redirect).toBe("manual");
    const localHeaders = capturedCalls[1]?.init?.headers as Record<string, string>;
    expect(localHeaders[VERCEL_PROTECTION_BYPASS_HEADER]).toBeUndefined();
    expect(localHeaders[BOT_AUTH_HEADERS.SIGNATURE]).toMatch(/^[a-f0-9]{64}$/);
  });

  it("rejects unapproved origins, unsafe HTTP destinations, and non-bare base URLs when bypass secret is configured", () => {
    const baseEnv = {
      DISCORD_APPLICATION_ID: "1583475178212691970",
      DISCORD_BOT_TOKEN: "test-bot-token-value-1234567890",
      DISCORD_GUILD_ID: "1578426647969923154",
      DISCORD_ATTENDANCE_CHANNEL_ID: "1583473693630136320",
      BOT_API_SHARED_SECRET: TEST_SECRET,
      APP_BASE_URL: AUTHORIZED_STAGING_ORIGIN,
    };

    // Valid staging env with bypass secret passes
    const validStaging = parseBotEnv({
      ...baseEnv,
      BOT_SHARED_API_BASE_URL: AUTHORIZED_STAGING_ORIGIN,
      VERCEL_AUTOMATION_BYPASS_SECRET: TEST_BYPASS_SECRET,
    });
    expect(validStaging.BOT_SHARED_API_BASE_URL).toBe(AUTHORIZED_STAGING_ORIGIN);
    expect(validStaging.VERCEL_AUTOMATION_BYPASS_SECRET).toBe(TEST_BYPASS_SECRET);
    expect(validStaging.BOT_API_TIMEOUT_MS).toBe(15000);

    // Valid local dev env with empty/omitted bypass secret passes
    const validLocal = parseBotEnv({
      ...baseEnv,
      BOT_SHARED_API_BASE_URL: "http://127.0.0.1:3000",
      APP_BASE_URL: "http://localhost:3000",
      VERCEL_AUTOMATION_BYPASS_SECRET: "",
    });
    expect(validLocal.VERCEL_AUTOMATION_BYPASS_SECRET).toBeUndefined();

    // Unapproved HTTPS host rejected
    expect(() =>
      parseBotEnv({
        ...baseEnv,
        BOT_SHARED_API_BASE_URL: "https://evil.example.com",
        VERCEL_AUTOMATION_BYPASS_SECRET: TEST_BYPASS_SECRET,
      }),
    ).toThrow(/authorized HTTPS staging origins/i);

    expect(
      () =>
        new HttpSharedAttendanceApiClient({
          baseUrl: "https://other-project.vercel.app",
          sharedSecret: TEST_SECRET,
          vercelProtectionBypassSecret: TEST_BYPASS_SECRET,
        }),
    ).toThrow(/authorized HTTPS staging origins/i);

    // Unsafe HTTP destination rejected when bypass secret is present
    expect(() =>
      parseBotEnv({
        ...baseEnv,
        BOT_SHARED_API_BASE_URL: "http://hiraiya-dtr-staging.vercel.app",
        VERCEL_AUTOMATION_BYPASS_SECRET: TEST_BYPASS_SECRET,
      }),
    ).toThrow(/non-HTTPS/i);

    expect(
      () =>
        new HttpSharedAttendanceApiClient({
          baseUrl: "http://127.0.0.1:3000",
          sharedSecret: TEST_SECRET,
          vercelProtectionBypassSecret: TEST_BYPASS_SECRET,
        }),
    ).toThrow(/non-HTTPS/i);

    // Non-bare base URL with path/credentials rejected
    expect(
      () =>
        new HttpSharedAttendanceApiClient({
          baseUrl: `${AUTHORIZED_STAGING_ORIGIN}/subpath`,
          sharedSecret: TEST_SECRET,
          vercelProtectionBypassSecret: TEST_BYPASS_SECRET,
        }),
    ).toThrow(/bare origin/i);
  });

  it("rejects 3xx redirects without forwarding credentials and redacts bypass secrets from logs and errors", async () => {
    const redirectFetch = vi.fn(
      async () =>
        new Response("Protected by Vercel Authentication", {
          status: 302,
          headers: { location: "https://vercel.com/sso-api?url=https://hiraiya-dtr-staging.vercel.app" },
        }),
    ) as unknown as typeof fetch;

    const client = new HttpSharedAttendanceApiClient({
      baseUrl: AUTHORIZED_STAGING_ORIGIN,
      sharedSecret: TEST_SECRET,
      vercelProtectionBypassSecret: TEST_BYPASS_SECRET,
      maxRetries: 2,
      fetchImpl: redirectFetch,
      sleep: async () => {},
    });

    await expect(client.getProgress("D-1")).rejects.toMatchObject({
      code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
      statusCode: 302,
      retryable: false,
    });
    // Fail-fast: never retries or follows redirects
    expect(redirectFetch).toHaveBeenCalledTimes(1);

    // Redaction in API errors, network exceptions, and redactBotSecrets helper
    const leakyErrorFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            ok: false,
            error: {
              code: API_ERROR_CODES.UNAUTHORIZED,
              message: `Auth failed with ${TEST_BYPASS_SECRET} and ${TEST_SECRET}`,
            },
          }),
          { status: 401, headers: { "content-type": "application/json" } },
        ),
    ) as unknown as typeof fetch;

    const leakyClient = new HttpSharedAttendanceApiClient({
      baseUrl: AUTHORIZED_STAGING_ORIGIN,
      sharedSecret: TEST_SECRET,
      vercelProtectionBypassSecret: TEST_BYPASS_SECRET,
      maxRetries: 0,
      fetchImpl: leakyErrorFetch,
      sleep: async () => {},
    });

    let errMsg = "";
    try {
      await leakyClient.getProgress("D-1");
    } catch (e) {
      errMsg = e instanceof Error ? e.message : String(e);
    }
    expect(errMsg).not.toContain(TEST_BYPASS_SECRET);
    expect(errMsg).not.toContain(TEST_SECRET);

    const redacted = redactBotSecrets(
      `Header x-vercel-protection-bypass: ${TEST_BYPASS_SECRET} and raw ${TEST_BYPASS_SECRET}`,
      [TEST_BYPASS_SECRET],
    );
    expect(redacted).not.toContain(TEST_BYPASS_SECRET);
    expect(redacted).toContain("[REDACTED]");

    // HTTP 202 PENDING_OR_UNCERTAIN must NEVER be returned as a confirmed Time In success
    const pendingFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            ok: true,
            data: {
              outcome: "PENDING_OR_UNCERTAIN",
              commandId: "CMD-12345678-aaaa-bbbb",
              state: "QUEUED",
              statusUrl: "/api/operations/CMD-12345678-aaaa-bbbb",
              message: "Operation is awaiting authoritative confirmation.",
            },
          }),
          { status: 202, headers: { "content-type": "application/json" } },
        ),
    ) as unknown as typeof fetch;

    const pendingClient = new HttpSharedAttendanceApiClient({
      baseUrl: AUTHORIZED_STAGING_ORIGIN,
      sharedSecret: TEST_SECRET,
      vercelProtectionBypassSecret: TEST_BYPASS_SECRET,
      maxRetries: 2,
      fetchImpl: pendingFetch,
      sleep: async () => {},
    });

    await expect(
      pendingClient.timeIn({ discordUserId: "D-1", idempotencyKey: "discord:pending-1" }),
    ).rejects.toMatchObject({
      code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
      statusCode: 202,
      retryable: false,
    });
    expect(pendingFetch).toHaveBeenCalledTimes(1);
  });
});
