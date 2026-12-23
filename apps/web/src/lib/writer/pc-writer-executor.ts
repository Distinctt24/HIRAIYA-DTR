import {
  API_ERROR_CODES,
  type InternProfile,
  type SignedWriteCommandEnvelope,
} from "@hiraiya/core";
import { AdminSaveHolidaysSchema, AdminUpsertUserSchema } from "@/lib/auth/api-schemas";
import {
  executeAdminHolidaysMutation,
  executeAdminUserMutation,
  type AdminMutationServices,
} from "@/lib/sheets/admin-mutations";
import { SheetsDataError } from "@/lib/sheets/errors";
import type { AttendanceDataService } from "@/lib/sheets/orchestrator";
import type { WriteExecutionResult } from "./pc-writer-worker";

export interface PcWriterExecutorServices extends AdminMutationServices {
  readonly dataService: AttendanceDataService;
}

/**
 * Authoritative command executor for all 9 signed write operations supported by
 * the outbound-only Windows PC writer:
 * - Intern: `TIME_IN`, `TIME_OUT`, `SUBMIT_CORRECTION`
 * - Supervisor: `REVIEW_CORRECTION`, `SUPERVISOR_ADD_SESSION`, `SUPERVISOR_EDIT_SESSION`
 * - Administrator: `ADMIN_CREATE_USER`, `ADMIN_UPDATE_USER`, `ADMIN_UPDATE_HOLIDAYS`
 *
 * Preserves authoritative event timestamps (`payload.requestedAt` or `cmd.issuedAt`)
 * so queue processing latency NEVER alters recorded Time In / Time Out timestamps.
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
        return {
          statusCode: data.idempotentReplay ? 200 : 201,
          resultData: data as unknown as Record<string, unknown>,
        };
      }

      case "TIME_OUT": {
        const data = await services.dataService.recordTimeOut({
          internId: actor.internId,
          nowTimestamp,
          idempotencyKey: cmd.idempotencyKey,
        });
        return {
          statusCode: 200,
          resultData: data as unknown as Record<string, unknown>,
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
    }
  };
}
