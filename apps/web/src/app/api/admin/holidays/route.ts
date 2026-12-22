import crypto from "node:crypto";
import { API_ERROR_CODES, isValidIsoDate, type HolidayEntry } from "@hiraiya/core";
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
import { computeAdminPayloadHash, computeCalendarRevision } from "@/lib/sheets/admin-audit";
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

    // Validate real calendar dates (including leap years) & reject duplicate holidayDate entries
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
        },
      });
      return jsonSuccess(
        dispatched.outcome === "SUCCEEDED" ? dispatched.data : dispatched,
        dispatched.statusCode,
      );
    }

    const canonicalHolidays = [...body.holidays]
      .map((h) => ({
        holidayDate: h.holidayDate,
        name: h.name.trim(),
        type: h.type,
        notes: (h.notes ?? "").trim(),
      }))
      .sort((a, b) => a.holidayDate.localeCompare(b.holidayDate));
    const payloadHash = computeAdminPayloadHash({ holidays: canonicalHolidays });

    const now = runtime.nowIso();

    const result = await runtime.locks.withGlobalLock(async () => {
      // Fail closed if mandatory Admin Audit Logs tab is missing or unreadable
      await runtime.adminAudit.verifyAvailable();

      // Re-verify live actor authorization immediately before persistence inside lock (DEF-8D4-01)
      const liveActor = await runtime.users.findByInternId(actor.internId);
      if (!liveActor || liveActor.status !== "ACTIVE") {
        throw new SheetsDataError({
          code: API_ERROR_CODES.UNAUTHORIZED,
          message: "Account is inactive or no longer authorized.",
          statusCode: 401,
        });
      }
      if (liveActor.role !== "ADMIN") {
        throw new SheetsDataError({
          code: API_ERROR_CODES.FORBIDDEN,
          message: "You do not have permission to access this resource.",
          statusCode: 403,
        });
      }

      const existing = await runtime.holidays.listAll();
      const currentVersion = computeCalendarRevision(existing);

      // Persistent idempotency replay check via Admin Audit Logs
      if (idempotencyKey) {
        const priorEvents = await runtime.adminAudit.findByIdempotencyKey(idempotencyKey);
        if (priorEvents.length > 0) {
          const conflicting = priorEvents.find(
            (e) => e.payloadHash && e.payloadHash !== payloadHash,
          );
          if (conflicting) {
            throw new SheetsDataError({
              code: API_ERROR_CODES.IDEMPOTENCY_CONFLICT,
              message: "This idempotency key was already used with a different holiday payload.",
              statusCode: 409,
            });
          }
          const completed = priorEvents.find(
            (e) => e.operationState === "APPLIED" || e.operationState === "RECONCILED",
          );
          if (completed) {
            return {
              holidays: existing,
              calendarVersion: currentVersion,
              idempotentReplay: true,
            };
          }
          // Interrupted holiday save where calendar was already persisted before APPLIED event
          const prepared = priorEvents.find((e) => e.operationState === "PREPARED");
          if (prepared) {
            const currentCanonical = [...existing]
              .map((h) => ({
                holidayDate: h.holidayDate,
                name: h.name.trim(),
                type: h.type,
                notes: (h.notes ?? "").trim(),
              }))
              .sort((a, b) => a.holidayDate.localeCompare(b.holidayDate));
            if (JSON.stringify(currentCanonical) === JSON.stringify(canonicalHolidays)) {
              await runtime.adminAudit.append({
                eventId: `ADM-EVT-${crypto.randomUUID()}`,
                operationId: prepared.operationId,
                operationState: "RECONCILED",
                actorUserId: liveActor.internId,
                entityType: "HOLIDAY_CALENDAR",
                entityId: "GLOBAL_CALENDAR",
                action: prepared.action,
                beforeJson: prepared.beforeJson,
                afterJson: prepared.afterJson,
                reason: "Reconciled interrupted holiday calendar save on identical idempotent replay.",
                idempotencyKey,
                payloadHash,
                createdAt: now,
              });
              return {
                holidays: existing,
                calendarVersion: currentVersion,
                idempotentReplay: true,
              };
            }
          }
        }
      }

      // Mandatory optimistic concurrency check inside global write lock (A-02)
      const expectedVersion = body.expectedCalendarVersion?.trim();
      if (!expectedVersion) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message:
            "Missing expectedCalendarVersion concurrency token. Refresh the holiday calendar and try again.",
          statusCode: 400,
        });
      }
      if (expectedVersion !== currentVersion) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.CONFLICT,
          message:
            "The holiday calendar was modified by another administrator. Refresh to review the latest entries before saving.",
          statusCode: 409,
        });
      }

      const existingByDate = new Map(existing.map((e) => [e.holidayDate, e]));

      // Preserve updatedBy / updatedAt metadata for unchanged holiday records
      const entries: HolidayEntry[] = body.holidays
        .map((h) => {
          const trimmedName = h.name.trim();
          const normalizedNotes = (h.notes ?? "").trim() || undefined;
          const prev = existingByDate.get(h.holidayDate);
          const isUnchanged =
            prev !== undefined &&
            prev.name === trimmedName &&
            prev.type === h.type &&
            (prev.notes ?? undefined) === normalizedNotes;

          return {
            holidayDate: h.holidayDate,
            name: trimmedName,
            type: h.type,
            notes: normalizedNotes,
            updatedBy: isUnchanged ? (prev.updatedBy ?? actor.internId) : actor.internId,
            updatedAt: isUnchanged ? (prev.updatedAt ?? now) : now,
          };
        })
        .sort((a, b) => a.holidayDate.localeCompare(b.holidayDate));

      const operationId = `ADM-OP-${crypto.randomUUID()}`;
      const beforeSummary = JSON.stringify({
        count: existing.length,
        calendarVersion: currentVersion,
        dates: existing.map((e) => `${e.holidayDate}:${e.type}`),
      });
      const nextVersion = computeCalendarRevision(entries);
      const afterSummary = JSON.stringify({
        count: entries.length,
        calendarVersion: nextVersion,
        dates: entries.map((e) => `${e.holidayDate}:${e.type}`),
      });
      const reasonText = body.reason?.trim() || "Administrative holiday calendar update";

      await runtime.adminAudit.append({
        eventId: `ADM-EVT-${crypto.randomUUID()}`,
        operationId,
        operationState: "PREPARED",
        actorUserId: liveActor.internId,
        entityType: "HOLIDAY_CALENDAR",
        entityId: "GLOBAL_CALENDAR",
        action: "HOLIDAY_CALENDAR_REPLACE",
        beforeJson: beforeSummary,
        afterJson: afterSummary,
        reason: reasonText,
        idempotencyKey,
        payloadHash,
        createdAt: now,
      });

      try {
        await runtime.holidays.saveAll(entries);
      } catch (persistErr) {
        await runtime.adminAudit
          .append({
            eventId: `ADM-EVT-${crypto.randomUUID()}`,
            operationId,
            operationState: "FAILED",
            actorUserId: liveActor.internId,
            entityType: "HOLIDAY_CALENDAR",
            entityId: "GLOBAL_CALENDAR",
            action: "HOLIDAY_CALENDAR_REPLACE",
            beforeJson: beforeSummary,
            afterJson: afterSummary,
            reason: `Holiday calendar save failed: ${persistErr instanceof Error ? persistErr.message : "unknown error"}`,
            idempotencyKey,
            payloadHash,
            createdAt: runtime.nowIso(),
          })
          .catch(() => {});
        throw persistErr;
      }

      await runtime.adminAudit.append({
        eventId: `ADM-EVT-${crypto.randomUUID()}`,
        operationId,
        operationState: "APPLIED",
        actorUserId: liveActor.internId,
        entityType: "HOLIDAY_CALENDAR",
        entityId: "GLOBAL_CALENDAR",
        action: "HOLIDAY_CALENDAR_REPLACE",
        beforeJson: beforeSummary,
        afterJson: afterSummary,
        reason: reasonText,
        idempotencyKey,
        payloadHash,
        createdAt: runtime.nowIso(),
      });

      return {
        holidays: entries,
        calendarVersion: nextVersion,
        idempotentReplay: false,
      };
    });

    return jsonSuccess(result);
  } catch (err) {
    return jsonError(err);
  }
}
