import { afterEach, describe, expect, it } from "vitest";
import { POST as postBotTimeIn } from "@/app/api/bot/time-in/route";
import { POST as postBotTimeOut } from "@/app/api/bot/time-out/route";
import { GET as getBotProgress } from "@/app/api/bot/progress/route";
import { POST as postCorrection } from "@/app/api/corrections/route";
import { POST as postReviewCorrection } from "@/app/api/corrections/[requestId]/review/route";
import { PUT as putAdminHolidays } from "@/app/api/admin/holidays/route";
import {
  BOT_NONCE_HEADER,
  BOT_SIGNATURE_HEADER,
  BOT_TIMESTAMP_HEADER,
  BOT_VERSION_HEADER,
  CSRF_HEADER_NAME,
  CSRF_HEADER_VALUE,
  RATE_LIMIT_RULES,
  setAppRuntimeForTests,
} from "@/lib/auth";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

describe("Phase 7C Bot HMAC, Replay Prevention, CSRF, Request Bounds & Rate Limiting (Offline Mocked)", () => {
  it("verifies Bot HMAC signatures, rejects tampering/expiry/future/replays, and allows legitimate fresh-nonce idempotent retries", async () => {
    const h = await setupTestHarness();
    const url = "http://localhost:3000/api/bot/time-in";
    const body = JSON.stringify({ discordUserId: "D-INT-1" });

    // 1. Valid signed Time In
    const req1 = h.buildBotRequest({
      method: "POST",
      url,
      body,
      nonce: "nonce-unique-1001",
      idempotencyKey: "discord:int-1001",
    });
    const res1 = await postBotTimeIn(req1);
    expect(res1.status).toBe(201);
    const json1 = await res1.json();
    expect(json1.ok).toBe(true);

    // 2. Malicious replay reusing the exact same nonce -> 401 rejected!
    const replayReq = h.buildBotRequest({
      method: "POST",
      url,
      body,
      nonce: "nonce-unique-1001",
      idempotencyKey: "discord:int-1001",
    });
    const replayRes = await postBotTimeIn(replayReq);
    expect(replayRes.status).toBe(401);

    // 3. Legitimate retry: fresh nonce + fresh signature + SAME X-Idempotency-Key -> 200 idempotent replay
    const retryReq = h.buildBotRequest({
      method: "POST",
      url,
      body,
      nonce: "nonce-unique-1002",
      idempotencyKey: "discord:int-1001",
    });
    const retryRes = await postBotTimeIn(retryReq);
    expect(retryRes.status).toBe(200);
    const retryJson = await retryRes.json();
    expect(retryJson.data.idempotentReplay).toBe(true);
    expect(retryJson.data.session.sessionId).toBe(json1.data.session.sessionId);

    // 4. Invalid signature / wrong secret -> 401
    const badSig = await postBotTimeIn(
      h.buildBotRequest({
        method: "POST",
        url,
        body,
        idempotencyKey: "discord:int-1002",
        secret: "wrong-secret-0000000000000000000000000",
      }),
    );
    expect(badSig.status).toBe(401);

    // 5. Modified body after signing -> 401
    const signedReq = h.buildBotRequest({
      method: "POST",
      url,
      body,
      idempotencyKey: "discord:int-1003",
    });
    const tamperedBodyReq = new Request(url, {
      method: "POST",
      headers: {
        [BOT_VERSION_HEADER]: "v1",
        [BOT_TIMESTAMP_HEADER]: signedReq.headers.get(BOT_TIMESTAMP_HEADER)!,
        [BOT_NONCE_HEADER]: signedReq.headers.get(BOT_NONCE_HEADER)!,
        [BOT_SIGNATURE_HEADER]: signedReq.headers.get(BOT_SIGNATURE_HEADER)!,
        "x-idempotency-key": "discord:int-1003",
        "content-type": "application/json",
      },
      body: JSON.stringify({ discordUserId: "D-INT-2" }),
    });
    expect((await postBotTimeIn(tamperedBodyReq)).status).toBe(401);

    // 5b. Modified query parameter or modified idempotency key after signing -> 401
    const signedProg = h.buildBotRequest({
      method: "GET",
      url: "http://localhost:3000/api/bot/progress?discordUserId=D-INT-1",
    });
    const tamperedQueryReq = new Request(
      "http://localhost:3000/api/bot/progress?discordUserId=D-INT-2",
      {
        method: "GET",
        headers: {
          [BOT_VERSION_HEADER]: "v1",
          [BOT_TIMESTAMP_HEADER]: signedProg.headers.get(BOT_TIMESTAMP_HEADER)!,
          [BOT_NONCE_HEADER]: signedProg.headers.get(BOT_NONCE_HEADER)!,
          [BOT_SIGNATURE_HEADER]: signedProg.headers.get(BOT_SIGNATURE_HEADER)!,
        },
      },
    );
    expect((await getBotProgress(tamperedQueryReq)).status).toBe(401);

    const tamperedIdemReq = new Request(url, {
      method: "POST",
      headers: {
        [BOT_VERSION_HEADER]: "v1",
        [BOT_TIMESTAMP_HEADER]: signedReq.headers.get(BOT_TIMESTAMP_HEADER)!,
        [BOT_NONCE_HEADER]: signedReq.headers.get(BOT_NONCE_HEADER)!,
        [BOT_SIGNATURE_HEADER]: signedReq.headers.get(BOT_SIGNATURE_HEADER)!,
        "x-idempotency-key": "discord:int-TAMPERED",
        "content-type": "application/json",
      },
      body,
    });
    expect((await postBotTimeIn(tamperedIdemReq)).status).toBe(401);

    // 6. Expired timestamp (>60s old) and future timestamp (>15s ahead) -> 401
    const expired = await postBotTimeIn(
      h.buildBotRequest({
        method: "POST",
        url,
        body,
        timestampSec: Math.floor(h.clockMs.value / 1000) - 90,
        idempotencyKey: "discord:int-1004",
      }),
    );
    expect(expired.status).toBe(401);

    const future = await postBotTimeIn(
      h.buildBotRequest({
        method: "POST",
        url,
        body,
        timestampSec: Math.floor(h.clockMs.value / 1000) + 60,
        idempotencyKey: "discord:int-1005",
      }),
    );
    expect(future.status).toBe(401);

    // 7. Advance clock 9 hours -> Time Out + Progress check
    h.clockMs.value += 9 * 3600 * 1000;
    const outRes = await postBotTimeOut(
      h.buildBotRequest({
        method: "POST",
        url: "http://localhost:3000/api/bot/time-out",
        body,
        idempotencyKey: "discord:int-out-1",
      }),
    );
    expect(outRes.status).toBe(200);
    const outJson = await outRes.json();
    expect(outJson.data.progress.totalCreditedMinutes).toBe(480);

    const progRes = await getBotProgress(
      h.buildBotRequest({
        method: "GET",
        url: "http://localhost:3000/api/bot/progress?discordUserId=D-INT-1",
      }),
    );
    expect(progRes.status).toBe(200);
    const progJson = await progRes.json();
    expect(progJson.data.progress.totalCreditedMinutes).toBe(480);
  });

  it("enforces CSRF protection, streaming body size limits (even without Content-Length), strict schemas, and rate limits", async () => {
    const h = await setupTestHarness();
    const internCookie = await h.mintSessionCookie("INT-001", "D-INT-1");
    const adminCookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");

    const validCorrectionBody = JSON.stringify({
      attendanceDate: "2027-01-18",
      requestType: "ADD_MISSING_SESSION",
      proposedStartTimestamp: "2027-01-18T08:00:00+08:00",
      proposedEndTimestamp: "2027-01-18T17:00:00+08:00",
      reason: "Internet outage prevented Discord Time In",
    });

    // 1. CSRF: missing custom header -> 403
    const noCsrfHeader = await postCorrection(
      new Request("http://localhost:3000/api/corrections", {
        method: "POST",
        headers: { cookie: internCookie, origin: "http://localhost:3000" },
        body: validCorrectionBody,
      }),
    );
    expect(noCsrfHeader.status).toBe(403);

    // 2. CSRF: unauthorized Origin -> 403
    const badOrigin = await postCorrection(
      new Request("http://localhost:3000/api/corrections", {
        method: "POST",
        headers: {
          cookie: internCookie,
          origin: "https://evil.example",
          [CSRF_HEADER_NAME]: CSRF_HEADER_VALUE,
        },
        body: validCorrectionBody,
      }),
    );
    expect(badOrigin.status).toBe(403);

    // 3. Oversized streaming body WITHOUT Content-Length header -> 413
    const hugeChunk = new TextEncoder().encode("x".repeat(20 * 1024));
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(hugeChunk);
        controller.close();
      },
    });
    const oversizedReq = new Request("http://localhost:3000/api/corrections", {
      method: "POST",
      headers: h.browserHeaders(internCookie),
      body: stream,
      // @ts-expect-error Node fetch requires duplex for ReadableStream bodies
      duplex: "half",
    });
    expect((await postCorrection(oversizedReq)).status).toBe(413);

    // 4. Unexpected extra field rejected by .strict() -> 400
    const extraField = await postCorrection(
      new Request("http://localhost:3000/api/corrections", {
        method: "POST",
        headers: h.browserHeaders(internCookie),
        body: JSON.stringify({
          attendanceDate: "2027-01-18",
          requestType: "ADD_MISSING_SESSION",
          reason: "Internet outage prevented Discord Time In",
          role: "ADMIN", // privilege escalation attempt
        }),
      }),
    );
    expect(extraField.status).toBe(400);

    // 5. Oversized holidays array (>100) rejected -> 400
    const tooManyHolidays = Array.from({ length: 105 }, (_, i) => ({
      holidayDate: `2027-01-${String((i % 28) + 1).padStart(2, "0")}`,
      name: `H-${i}`,
      type: "OFF" as const,
    }));
    const oversizedArrayRes = await putAdminHolidays(
      new Request("http://localhost:3000/api/admin/holidays", {
        method: "PUT",
        headers: h.browserHeaders(adminCookie),
        body: JSON.stringify({ holidays: tooManyHolidays }),
      }),
    );
    expect(oversizedArrayRes.status).toBe(400);

    // 6. Correction submission + assigned supervisor review approval end-to-end
    const createRes = await postCorrection(
      new Request("http://localhost:3000/api/corrections", {
        method: "POST",
        headers: h.browserHeaders(internCookie),
        body: validCorrectionBody,
      }),
    );
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    const requestId = created.data.request.requestId as string;

    const sup1Cookie = await h.mintSessionCookie("SUP-001", "D-SUP-1");
    const reviewRes = await postReviewCorrection(
      new Request(`http://localhost:3000/api/corrections/${requestId}/review`, {
        method: "POST",
        headers: h.browserHeaders(sup1Cookie),
        body: JSON.stringify({
          decision: "APPROVED",
          reviewNotes: "Verified internet outage report with intern",
          idempotencyKey: "web:rev-1",
        }),
      }),
      { params: Promise.resolve({ requestId }) },
    );
    expect(reviewRes.status).toBe(200);
    const revJson = await reviewRes.json();
    expect(revJson.data.adjustment.progress.totalCreditedMinutes).toBe(480);

    // 7. Rate limit exhaustion returns 429 + Retry-After
    for (let i = 0; i < RATE_LIMIT_RULES.WEB_MUTATION.limit; i++) {
      h.runtime.rateLimiter.check(RATE_LIMIT_RULES.WEB_MUTATION, "INT-001", h.clockMs.value);
    }
    const limitedRes = await postCorrection(
      new Request("http://localhost:3000/api/corrections", {
        method: "POST",
        headers: h.browserHeaders(internCookie),
        body: validCorrectionBody,
      }),
    );
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.headers.get("retry-after")).toBeTruthy();
  });
});
