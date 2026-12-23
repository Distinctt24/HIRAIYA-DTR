import {
  API_ERROR_CODES,
  type InternProfile,
  type SignedWriteCommandEnvelope,
} from "@hiraiya/core";
import {
  ActivateApprovedInternSchema,
  AdminSaveHolidaysSchema,
  AdminUpsertUserSchema,
} from "@/lib/auth/api-schemas";
import {
  executeAdminHolidaysMutation,
  executeAdminUserMutation,
  type AdminMutationServices,
} from "@/lib/sheets/admin-mutations";
import { SheetsDataError } from "@/lib/sheets/errors";
import type { AttendanceDataService } from "@/lib/sheets/orchestrator";
import type {
  RegistrationOnboardingService,
  ShiftAttendanceService,
} from "@/lib/sheets/shift-and-onboarding-repos";
import type { WriteExecutionResult } from "./pc-writer-worker";

export interface PcWriterExecutorServices extends AdminMutationServices {
  readonly dataService: AttendanceDataService;
  readonly shiftService?: ShiftAttendanceService;
  readonly onboardingService?: RegistrationOnboardingService;
}

/**
 * Authoritative command executor for all signed write operations supported by
 * the outbound-only Windows PC writer:
 * - Intern Attendance & Flexible Shifts: `TIME_IN`, `TIME_OUT`, `SHIFT_BREAK_OUT`,
 *   `SHIFT_BREAK_IN`, `SHIFT_PAUSE`, `SHIFT_RESUME`, `SUBMIT_CORRECTION`
 * - Supervisor: `REVIEW_CORRECTION`, `SUPERVISOR_ADD_SESSION`, `SUPERVISOR_EDIT_SESSION`
 * - Administrator & Onboarding: `ADMIN_CREATE_USER`, `ADMIN_UPDATE_USER`,
 *   `ADMIN_UPDATE_HOLIDAYS`, `CREATE_REGISTRATION_REQUEST`,
 *   `REVIEW_REGISTRATION_REQUEST`, `MARK_REGISTRATION_NOTIFIED`,
 *   `ACTIVATE_APPROVED_INTERN`
 *
 * Preserves authoritative event timestamps (`payload.requestedAt` or `cmd.issuedAt`)
 * so queue processing latency NEVER alters recorded shift timestamps.
 */
export function createPcWriterCommandExecutor(services: PcWriterExecutorServices) {
  return async function executeMutation(
    cmd: SignedWriteCommandEnvelope,
    actor: InternProfile,
  ): Promise<WriteExecutionResult> {
    const nowTimestamp =
      typeof cmd.payload.requestedAt === "string" && cmd.payload.requestedAt.length > 0
        ? cmd.payload.requestedAt
        : cmd.issuedAt;
    const actorCtx = {
      userId: actor.internId,
      fullName: actor.fullName,
      role: actor.role,
    };

    switch (cmd.operationType) {
      case "TIME_IN": {
        const data = await services.dataService.recordTimeIn({
          internId: actor.internId,
          nowTimestamp,
          idempotencyKey: cmd.idempotencyKey,
          source: "DISCORD",
        });
        let shiftSnapshot = null;
        if (services.shiftService) {
          try {
            const sh = await services.shiftService.recordShiftEvent({
              internId: actor.internId,
              eventType: "TIME_IN",
              nowTimestamp,
              idempotencyKey: `shift:${cmd.idempotencyKey}`,
              source: "DISCORD",
            });
            shiftSnapshot = sh.snapshot;
          } catch {
            // Legacy 8-tab sheets without `Shift Events` tab continue cleanly
          }
        }
        return {
          statusCode: data.idempotentReplay ? 200 : 201,
          resultData: {
            ...(data as unknown as Record<string, unknown>),
            ...(shiftSnapshot ? { shift: shiftSnapshot } : {}),
          },
        };
      }

      case "TIME_OUT": {
        let shiftSnapshot = null;
        if (services.shiftService) {
          try {
            const sh = await services.shiftService.recordShiftEvent({
              internId: actor.internId,
              eventType: "TIME_OUT",
              nowTimestamp,
              idempotencyKey: `shift:${cmd.idempotencyKey}`,
              source: "DISCORD",
            });
            shiftSnapshot = sh.snapshot;
          } catch (err) {
            // Propagate authoritative rounding/boundary rejections; only ignore missing tab on legacy 8-tab sheets
            if (
              err instanceof SheetsDataError &&
              err.code === API_ERROR_CODES.INVALID_ROUNDED_INTERVAL
            ) {
              throw err;
            }
          }
        }
        const data = await services.dataService.recordTimeOut({
          internId: actor.internId,
          nowTimestamp,
          idempotencyKey: cmd.idempotencyKey,
        });
        return {
          statusCode: 200,
          resultData: {
            ...(data as unknown as Record<string, unknown>),
            ...(shiftSnapshot ? { shift: shiftSnapshot } : {}),
          },
        };
      }

      case "SHIFT_BREAK_OUT":
      case "SHIFT_LUNCH_BREAK_OUT":
      case "SHIFT_BREAK_1_OUT":
      case "SHIFT_BREAK_2_OUT":
      case "SHIFT_BREAK_IN":
      case "SHIFT_PAUSE":
      case "SHIFT_RESUME": {
        if (!services.shiftService) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
            message: "Shift attendance service is not configured on this writer.",
            statusCode: 503,
          });
        }
        const eventTypeMap = {
          SHIFT_BREAK_OUT: "BREAK_OUT",
          SHIFT_LUNCH_BREAK_OUT: "LUNCH_BREAK_OUT",
          SHIFT_BREAK_1_OUT: "BREAK_1_OUT",
          SHIFT_BREAK_2_OUT: "BREAK_2_OUT",
          SHIFT_BREAK_IN: "BREAK_IN",
          SHIFT_PAUSE: "SESSION_PAUSE",
          SHIFT_RESUME: "SESSION_RESUME",
        } as const;
        const result = await services.shiftService.recordShiftEvent({
          internId: actor.internId,
          eventType: eventTypeMap[cmd.operationType],
          nowTimestamp,
          idempotencyKey: cmd.idempotencyKey,
          source: "DISCORD",
          notes: typeof cmd.payload.notes === "string" ? cmd.payload.notes : undefined,
        });
        return {
          statusCode: result.idempotentReplay ? 200 : 201,
          resultData: result as unknown as Record<string, unknown>,
        };
      }

      case "SUBMIT_CORRECTION": {
        const data = await services.dataService.submitCorrectionRequest({
          internId: actor.internId,
          idempotencyKey: cmd.idempotencyKey,
          nowTimestamp,
          attendanceDate: String(cmd.payload.attendanceDate ?? ""),
          requestType: cmd.payload.requestType as never,
          targetSessionId: (cmd.payload.targetSessionId as string | null) ?? null,
          proposedStartTimestamp: (cmd.payload.proposedStartTimestamp as string | null) ?? null,
          proposedEndTimestamp: (cmd.payload.proposedEndTimestamp as string | null) ?? null,
          reason: String(cmd.payload.reason ?? ""),
        });
        return {
          statusCode: 201,
          resultData: data as unknown as Record<string, unknown>,
        };
      }

      case "REVIEW_CORRECTION": {
        const data = await services.dataService.reviewCorrectionRequest({
          requestId: String(cmd.payload.requestId ?? ""),
          actor: actorCtx,
          decision: cmd.payload.decision as "APPROVED" | "REJECTED",
          reviewNotes: String(cmd.payload.reviewNotes ?? ""),
          idempotencyKey: cmd.idempotencyKey,
          nowTimestamp,
        });
        return {
          statusCode: 200,
          resultData: data as unknown as Record<string, unknown>,
        };
      }

      case "SUPERVISOR_ADD_SESSION":
      case "SUPERVISOR_EDIT_SESSION": {
        const data = await services.dataService.applySupervisorAdjustment({
          actor: actorCtx,
          internId: String(cmd.payload.internId ?? ""),
          actionType: cmd.payload.actionType as never,
          targetSessionId: (cmd.payload.targetSessionId as string | null) ?? null,
          patch: {
            attendanceDate: (cmd.payload.attendanceDate as string | undefined) ?? undefined,
            startTimestamp: (cmd.payload.startTimestamp as string | undefined) ?? undefined,
            endTimestamp: (cmd.payload.endTimestamp as string | null | undefined) ?? undefined,
            remarks: (cmd.payload.remarks as string | undefined) ?? undefined,
          },
          reason: String(cmd.payload.reason ?? ""),
          idempotencyKey: cmd.idempotencyKey,
          nowTimestamp,
        });
        return {
          statusCode: cmd.operationType === "SUPERVISOR_ADD_SESSION" ? 201 : 200,
          resultData: data as unknown as Record<string, unknown>,
        };
      }

      case "ADMIN_CREATE_USER":
      case "ADMIN_UPDATE_USER": {
        const parsed = AdminUpsertUserSchema.safeParse({
          internId: cmd.payload.internId,
          discordUserId: cmd.payload.discordUserId,
          fullName: cmd.payload.fullName,
          email: cmd.payload.email ?? "",
          school: cmd.payload.school,
          course: cmd.payload.course,
          team: cmd.payload.team,
          role: cmd.payload.role,
          canEditAttendance: cmd.payload.canEditAttendance,
          permissions: Array.isArray(cmd.payload.permissions) ? cmd.payload.permissions : undefined,
          supervisorId: cmd.payload.supervisorId ?? "",
          requiredMinutes: cmd.payload.requiredMinutes,
          startDate: cmd.payload.startDate,
          status: cmd.payload.status,
          expectedRevision:
            typeof cmd.payload.expectedRevision === "string"
              ? cmd.payload.expectedRevision
              : undefined,
          expectedUpdatedAt:
            typeof cmd.payload.expectedUpdatedAt === "string"
              ? cmd.payload.expectedUpdatedAt
              : undefined,
          reason: typeof cmd.payload.reason === "string" ? cmd.payload.reason : undefined,
        });
        if (!parsed.success) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.VALIDATION_ERROR,
            message: parsed.error.issues[0]?.message ?? "Invalid administrator user payload.",
            statusCode: 400,
          });
        }
        const mode = cmd.operationType === "ADMIN_CREATE_USER" ? "create_only" : "update_only";
        const result = await executeAdminUserMutation(
          {
            ...services,
            nowIso: services.nowIso ?? (() => nowTimestamp),
          },
          {
            mode,
            actorUserId: actor.internId,
            idempotencyKey: cmd.idempotencyKey,
            ...parsed.data,
          },
        );
        return {
          statusCode: result.created ? 201 : 200,
          resultData: {
            user: result.user,
            userRevision: result.userRevision,
            idempotentReplay: result.idempotentReplay,
          },
        };
      }

      case "ADMIN_UPDATE_HOLIDAYS": {
        const parsed = AdminSaveHolidaysSchema.safeParse({
          holidays: cmd.payload.holidays,
          expectedCalendarVersion:
            typeof cmd.payload.expectedCalendarVersion === "string"
              ? cmd.payload.expectedCalendarVersion
              : undefined,
          reason: typeof cmd.payload.reason === "string" ? cmd.payload.reason : undefined,
        });
        if (!parsed.success) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.VALIDATION_ERROR,
            message: parsed.error.issues[0]?.message ?? "Invalid holiday calendar payload.",
            statusCode: 400,
          });
        }
        const result = await executeAdminHolidaysMutation(
          {
            ...services,
            nowIso: services.nowIso ?? (() => nowTimestamp),
          },
          {
            actorUserId: actor.internId,
            idempotencyKey: cmd.idempotencyKey,
            holidays: parsed.data.holidays,
            expectedCalendarVersion: parsed.data.expectedCalendarVersion,
            reason: parsed.data.reason,
          },
        );
        return {
          statusCode: 200,
          resultData: {
            holidays: result.holidays,
            calendarVersion: result.calendarVersion,
            idempotentReplay: result.idempotentReplay,
          },
        };
      }

      case "CREATE_REGISTRATION_REQUEST": {
        if (!services.onboardingService) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
            message: "Onboarding service is not configured on this writer.",
            statusCode: 503,
          });
        }
        const res = await services.onboardingService.createOrRetrievePendingRequest({
          discordUserId: String(cmd.payload.discordUserId ?? ""),
          discordUsername: String(cmd.payload.discordUsername ?? ""),
          guildNickname: String(cmd.payload.guildNickname ?? ""),
          guildId: String(cmd.payload.guildId ?? ""),
          matchedRoleIds: Array.isArray(cmd.payload.matchedRoleIds)
            ? cmd.payload.matchedRoleIds.map(String)
            : [],
        });
        return {
          statusCode: res.created ? 201 : 200,
          resultData: res as unknown as Record<string, unknown>,
        };
      }

      case "MARK_REGISTRATION_NOTIFIED": {
        if (!services.onboardingService) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
            message: "Onboarding service is not configured on this writer.",
            statusCode: 503,
          });
        }
        const updated = await services.onboardingService.markNotificationDelivered({
          requestId: String(cmd.payload.requestId ?? ""),
          discordMessageId: String(cmd.payload.discordMessageId ?? ""),
          discordChannelId: String(cmd.payload.discordChannelId ?? ""),
        });
        return {
          statusCode: 200,
          resultData: { request: updated },
        };
      }

      case "REVIEW_REGISTRATION_REQUEST": {
        if (!services.onboardingService) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
            message: "Onboarding service is not configured on this writer.",
            statusCode: 503,
          });
        }
        const res = await services.onboardingService.reviewRegistrationRequest({
          requestId: String(cmd.payload.requestId ?? ""),
          reviewerUserId: actor.internId,
          decision: cmd.payload.decision as "APPROVED" | "DENIED",
          reviewNotes: typeof cmd.payload.reviewNotes === "string" ? cmd.payload.reviewNotes : undefined,
          idempotencyKey: cmd.idempotencyKey,
        });
        return {
          statusCode: 200,
          resultData: res as unknown as Record<string, unknown>,
        };
      }

      case "ACTIVATE_APPROVED_INTERN": {
        if (!services.onboardingService) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
            message: "Onboarding service is not configured on this writer.",
            statusCode: 503,
          });
        }
        const { requestId: rawRequestId, ...profilePayload } = cmd.payload;
        const parsed = ActivateApprovedInternSchema.safeParse(profilePayload);
        if (!parsed.success) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.INCOMPLETE_PROFILE,
            message:
              parsed.error.issues[0]?.message ??
              "Incomplete intern profile; all mandatory fields are required before activation.",
            statusCode: 400,
          });
        }
        const res = await services.onboardingService.activateApprovedIntern({
          requestId: String(rawRequestId ?? ""),
          actorUserId: actor.internId,
          ...parsed.data,
          idempotencyKey: cmd.idempotencyKey,
        });
        return {
          statusCode: 201,
          resultData: res as unknown as Record<string, unknown>,
        };
      }
    }
  };
}
