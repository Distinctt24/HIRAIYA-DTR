import type { InternProfile } from "@hiraiya/core";
import { assertCanReadIntern, getAppRuntime } from "@/lib/auth";
import { SheetsDataError } from "@/lib/sheets/errors";
import {
  buildAuthoritativeDtrReportModel,
  isValidDtrMonthKey,
  type AuthoritativeDtrReportModel,
  type DtrReportMode,
} from "./reporting-model";

export type DtrReportLoadResult =
  | { readonly ok: true; readonly data: AuthoritativeDtrReportModel }
  | {
      readonly ok: false;
      readonly reason: "forbidden" | "not_found" | "invalid_params" | "unavailable";
      readonly errorMessage: string;
    };

/**
 * Authoritative, strictly read-only server-side loader for Official DTR Reporting
 * (Monthly and Consolidated modes).
 *
 * - Enforces live account status and `assertCanReadIntern` BEFORE reading attendance data.
 * - Executes zero repository writes (never auto-repairs or persists derived summaries).
 * - Excludes Discord IDs, emails, idempotency keys, payload hashes, and raw audit JSON.
 */
export async function loadAuthoritativeDtrReport(params: {
  actor: InternProfile;
  targetInternId: string;
  mode: DtrReportMode;
  monthKey?: string | null;
}): Promise<DtrReportLoadResult> {
  if (params.actor.status !== "ACTIVE") {
    return {
      ok: false,
      reason: "forbidden",
      errorMessage: "Active account authentication is required to access DTR reports.",
    };
  }

  const normalizedMonth = params.monthKey?.trim() || null;
  if (params.mode === "monthly") {
    if (!normalizedMonth || !isValidDtrMonthKey(normalizedMonth)) {
      return {
        ok: false,
        reason: "invalid_params",
        errorMessage: "A valid month parameter (YYYY-MM) is required for monthly DTR reports.",
      };
    }
  }

  try {
    const runtime = getAppRuntime();
    const target = await assertCanReadIntern(params.actor, params.targetInternId, runtime.users);

    const monthFilter = params.mode === "monthly" ? (normalizedMonth ?? undefined) : undefined;
    const [sessions, dailySummaries, progress, holidays] = await Promise.all([
      runtime.attendance.listSessionsByIntern(target.internId, monthFilter),
      runtime.attendance.listDailySummaries(target.internId, monthFilter),
      runtime.attendance.getProgress(target.internId),
      runtime.holidays.listAll(),
    ]);

    const report = buildAuthoritativeDtrReportModel({
      mode: params.mode,
      monthKey: params.mode === "monthly" ? normalizedMonth : null,
      profile: target,
      sessions,
      dailySummaries,
      progress,
      holidays,
      generatedAtIso: runtime.nowIso(),
    });

    return { ok: true, data: report };
  } catch (err) {
    if (err instanceof SheetsDataError) {
      if (err.statusCode === 403) {
        return {
          ok: false,
          reason: "forbidden",
          errorMessage: "You do not have permission to view this DTR report.",
        };
      }
      if (err.statusCode === 404) {
        return {
          ok: false,
          reason: "not_found",
          errorMessage: "The requested intern record could not be found.",
        };
      }
    }
    return {
      ok: false,
      reason: "unavailable",
      errorMessage:
        "Unable to load authoritative DTR report data right now. Please try again in a moment.",
    };
  }
}
