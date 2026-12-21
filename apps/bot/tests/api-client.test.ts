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
  sha256Hex,
  signBotRequestV1,
} from "../src/api/client";

const TEST_SECRET = "test-shared-hmac-secret-32-chars-minimum-99";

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
});
