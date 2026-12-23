import crypto from "node:crypto";
import { API_ERROR_CODES, isValidIsoDate } from "@hiraiya/core";
import {
  IDEMPOTENCY_KEY_HEADER,
  RATE_LIMIT_RULES,
  SESSION_COOKIE_NAME,
  assertRole,
  assertValidCsrfRequest,
  getAppRuntime,
  getCookieFromRequest,
  jsonError,
  jsonSuccess,
  parseBoundedJson,
  readBoundedRawBody,
  resolveAuthenticatedUser,
} from "@/lib/auth";
import { AdminSaveHolidaysSchema } from "@/lib/auth/api-schemas";
import { computeCalendarRevision } from "@/lib/sheets/admin-audit";
import { executeAdminHolidaysMutation } from "@/lib/sheets/admin-mutations";
import { SheetsDataError } from "@/lib/sheets/errors";

export async function GET(request: Request) {
  try {
    const runtime = getAppRuntime();
    const actor = await resolveAuthenticatedUser({
      sessionCookie: getCookieFromRequest(request, SESSION_COOKIE_NAME),
      sessionSecret: runtime.authConfig.sessionSecret,
      users: runtime.users,
      nowDate: new Date(runtime.nowMs()),
    });
    assertRole(actor, ["ADMIN", "SUPERVISOR"]);
    await runtime.rateLimiter.assertAllowed(RATE_LIMIT_RULES.WEB_READ, actor.internId, runtime.nowMs());

    const holidays = await runtime.holidays.listAll();
    const calendarVersion = computeCalendarRevision(holidays);
    return jsonSuccess({ holidays, calendarVersion });
  } catch (err) {
    return jsonError(err);
  }
}

export async function PUT(request: Request) {
  try {
    const runtime = getAppRuntime();
    assertValidCsrfRequest(request, runtime.authConfig.trustedCsrfOrigins);

    const actor = await resolveAuthenticatedUser({
      sessionCookie: getCookieFromRequest(request, SESSION_COOKIE_NAME),
      sessionSecret: runtime.authConfig.sessionSecret,
      users: runtime.users,
      nowDate: new Date(runtime.nowMs()),
    });
    assertRole(actor, ["ADMIN"]);
    await runtime.rateLimiter.assertAllowed(
      RATE_LIMIT_RULES.ADMIN_MUTATION,
      actor.internId,
      runtime.nowMs(),
    );

    const rawBody = await readBoundedRawBody(request, 32 * 1024);
    const body = parseBoundedJson(rawBody, AdminSaveHolidaysSchema);
    const idempotencyKey =
      request.headers.get(IDEMPOTENCY_KEY_HEADER)?.trim() || body.idempotencyKey?.trim() || null;

    // Fast-fail calendar date validation before dispatching to PC writer
    const seenDates = new Set<string>();
    for (const h of body.holidays) {
      if (!isValidIsoDate(h.holidayDate)) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: `Invalid calendar date "${h.holidayDate}". Provide a real YYYY-MM-DD date.`,
          statusCode: 400,
        });
      }
      if (seenDates.has(h.holidayDate)) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: `Duplicate holiday date "${h.holidayDate}" is not permitted.`,
          statusCode: 400,
        });
      }
      seenDates.add(h.holidayDate);
    }

    if (runtime.mutationDispatcher) {
      const dispatched = await runtime.mutationDispatcher.dispatchAndAwait({
        idempotencyKey: idempotencyKey ?? `admin-holidays:${crypto.randomUUID()}`,
        operationType: "ADMIN_UPDATE_HOLIDAYS",
        targetScope: "global:holidays",
        actorUserId: actor.internId,
        actorDiscordUserId: actor.discordUserId,
        payload: {
          holidays: body.holidays,
          expectedCalendarVersion: body.expectedCalendarVersion ?? null,
          reason: body.reason ?? null,
        },
      });
      return jsonSuccess(
        dispatched.outcome === "SUCCEEDED" ? dispatched.data : dispatched,
        dispatched.statusCode,
      );
    }

    const result = await executeAdminHolidaysMutation(
      {
        users: runtime.users,
        holidays: runtime.holidays,
        adminAudit: runtime.adminAudit,
        dataService: runtime.dataService,
        locks: runtime.locks,
        nowIso: () => runtime.nowIso(),
      },
      {
        actorUserId: actor.internId,
        idempotencyKey,
        holidays: body.holidays,
        expectedCalendarVersion: body.expectedCalendarVersion,
        reason: body.reason,
      },
    );

    return jsonSuccess(result);
  } catch (err) {
    return jsonError(err);
  }
}
