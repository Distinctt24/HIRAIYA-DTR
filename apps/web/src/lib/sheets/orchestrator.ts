import crypto from "node:crypto";
import {
  API_ERROR_CODES,
  DEFAULT_ATTENDANCE_POLICY,
  computeAllDailySummaries,
  computeInternshipProgress,
  reconstructShiftSnapshot,
  validateSupervisorAdjustment,
  validateTimeIn,
  validateTimeOut,
  type AdjustmentLog,
  type AttendancePolicyConfig,
  type AttendanceRepository,
  type AttendanceSession,
  type AuditActionType,
  type AuditLogRepository,
  type CorrectionRepository,
  type CorrectionRequest,
  type DailySummary,
  type HolidayRepository,
  type InternshipProgress,
  type SessionSource,
  type ShiftEvent,
  type ShiftSnapshot,
  type SupervisorAdjustmentPatch,
  type UserRepository,
  type UserRole,
  type WriteLockManager,
} from "@hiraiya/core";
import { SheetsDataError } from "./errors";

export function computePayloadHash(payload: unknown): string {
  const canonical = JSON.stringify(payload);
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

function canonicalSessionFingerprint(session: AttendanceSession): string {
  return JSON.stringify({
    sessionId: session.sessionId,
    attendanceDate: session.attendanceDate,
    startTimestamp: session.startTimestamp,
    endTimestamp: session.endTimestamp,
    durationMinutes: session.durationMinutes,
    status: session.status,
    remarks: session.remarks,
    updatedAt: session.updatedAt,
  });
}

export interface ActorContext {
  readonly userId: string;
  readonly fullName: string;
  readonly role: UserRole;
}

export interface TimeInResult {
  readonly session: AttendanceSession;
  readonly idempotentReplay: boolean;
  readonly requiresSupervisorApproval: boolean;
}

export interface TimeOutResult {
  readonly session: AttendanceSession;
  readonly dailySummaries: DailySummary[];
  readonly progress: InternshipProgress;
  readonly idempotentReplay: boolean;
}

export interface SupervisorAdjustmentResult {
  readonly session: AttendanceSession;
  readonly auditLog: AdjustmentLog;
  readonly dailySummaries: DailySummary[];
  readonly progress: InternshipProgress;
  readonly idempotentReplay: boolean;
}

export interface RecalculationResult {
  readonly internId: string;
  readonly dailySummaries: DailySummary[];
  readonly progress: InternshipProgress;
}

/**
 * Attendance Data Integrity Orchestrator.
 *
 * Coordinates per-intern write locking, persistent idempotency checks (surviving
 * process restarts), authoritative-first writes, append-only audit logs, and
 * idempotent summary recalculation via `@hiraiya/core`.
 */
export class AttendanceDataService {
  private readonly policy: AttendancePolicyConfig;

  constructor(
    private readonly deps: {
      users: UserRepository;
      attendance: AttendanceRepository;
      corrections: CorrectionRepository;
      auditLogs: AuditLogRepository;
      holidays: HolidayRepository;
      locks: WriteLockManager;
      shiftEvents?: { listByIntern(internId: string): Promise<ShiftEvent[]> };
      policy?: AttendancePolicyConfig;
      generateId?: (prefix: string) => string;
    },
  ) {
    this.policy = deps.policy ?? DEFAULT_ATTENDANCE_POLICY;
  }

  private nextId(prefix: string): string {
    if (this.deps.generateId) return this.deps.generateId(prefix);
    return `${prefix}-${crypto.randomUUID()}`;
  }

  /**
   * Idempotent summary recalculation derived strictly from authoritative
   * Attendance Sessions + Holidays using `@hiraiya/core`.
   * Safe to invoke after any mutation OR to recover from partial write failures.
   */
  public async recalculateInternSummaries(
    internId: string,
    nowTimestamp: string,
  ): Promise<RecalculationResult> {
    const [intern, sessions, holidays] = await Promise.all([
      this.deps.users.findByInternId(internId),
      this.deps.attendance.listSessionsByIntern(internId),
      this.deps.holidays.listAll(),
    ]);

    if (!intern) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.NOT_FOUND,
        message: `Intern "${internId}" not found during summary recalculation.`,
        statusCode: 404,
      });
    }

    let shiftSnapshots: ShiftSnapshot[] | undefined;
    if (this.deps.shiftEvents) {
      try {
        const events = await this.deps.shiftEvents.listByIntern(internId);
        const byShift = new Map<string, ShiftEvent[]>();
        for (const ev of events) {
          const list = byShift.get(ev.shiftId) ?? [];
          list.push(ev);
          byShift.set(ev.shiftId, list);
        }
        const snaps: ShiftSnapshot[] = [];
        for (const evs of byShift.values()) {
          const snap = reconstructShiftSnapshot(evs, nowTimestamp);
          if (snap) snaps.push(snap);
        }
        shiftSnapshots = snaps;
      } catch {
        // Legacy 8-tab sheets without Shift Events tab fall back cleanly
      }
    }

    const dailySummaries = computeAllDailySummaries({
      internId,
      sessions,
      holidays,
      policy: this.policy,
      recalculatedAt: nowTimestamp,
      shiftSnapshots,
    });

    const progress = computeInternshipProgress({
      internId,
      dailySummaries,
      sessions,
      requiredMinutes: intern.requiredMinutes,
      startDate: intern.startDate,
      holidays,
      nowTimestamp,
      policy: this.policy,
    });

    await this.deps.locks.withNamedLock("tab:daily_summary", async () => {
      await this.deps.attendance.replaceDailySummariesForIntern(internId, dailySummaries);
    });
    await this.deps.attendance.upsertProgress(progress);

    return { internId, dailySummaries, progress };
  }

  public async recordTimeIn(params: {
    internId: string;
    nowTimestamp: string;
    idempotencyKey: string;
    source?: SessionSource;
  }): Promise<TimeInResult> {
    return this.deps.locks.withInternLock(params.internId, async () => {
      const payloadHash = computePayloadHash({
        op: "TIME_IN",
        internId: params.internId,
      });

      // Persistent restart-safe idempotency check
      const existingByKey = await this.deps.attendance.findSessionByIdempotencyKey(
        params.idempotencyKey,
      );
      if (existingByKey) {
        if (existingByKey.payloadHash && existingByKey.payloadHash !== payloadHash) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.IDEMPOTENCY_CONFLICT,
            message: `Idempotency key "${params.idempotencyKey}" was already used with a different request payload.`,
            statusCode: 409,
          });
        }
        return {
          session: existingByKey,
          idempotentReplay: true,
          requiresSupervisorApproval: false,
        };
      }

      const [existingSessions, holidays] = await Promise.all([
        this.deps.attendance.listSessionsByIntern(params.internId),
        this.deps.holidays.listAll(),
      ]);

      const validation = validateTimeIn({
        existingSessions,
        nowTimestamp: params.nowTimestamp,
        holidays,
        policy: this.policy,
      });
      if (!validation.ok) {
        throw new SheetsDataError({
          code: validation.code,
          message: validation.message,
          statusCode: 409,
          details: validation.details,
        });
      }

      const newSession: AttendanceSession = {
        sessionId: this.nextId("SES"),
        internId: params.internId,
        attendanceDate: validation.data.attendanceDate,
        startTimestamp: validation.data.startTimestamp,
        endTimestamp: null,
        durationMinutes: null,
        source: params.source ?? "DISCORD",
        status: "ACTIVE",
        remarks: "",
        idempotencyKey: params.idempotencyKey,
        payloadHash,
        timeOutIdempotencyKey: null,
        timeOutPayloadHash: null,
        originalStartTimestamp: validation.data.startTimestamp,
        originalEndTimestamp: null,
        createdAt: params.nowTimestamp,
        updatedAt: params.nowTimestamp,
      };

      await this.deps.attendance.appendSession(newSession);

      return {
        session: newSession,
        idempotentReplay: false,
        requiresSupervisorApproval: validation.data.requiresSupervisorApproval,
      };
    });
  }

  public async recordTimeOut(params: {
    internId: string;
    nowTimestamp: string;
    idempotencyKey: string;
  }): Promise<TimeOutResult> {
    return this.deps.locks.withInternLock(params.internId, async () => {
      const payloadHash = computePayloadHash({
        op: "TIME_OUT",
        internId: params.internId,
      });

      // Persistent restart-safe idempotency check (also heals partial summary failures on retry!)
      const existingClosed = await this.deps.attendance.findSessionByTimeOutIdempotencyKey(
        params.idempotencyKey,
      );
      if (existingClosed) {
        if (existingClosed.timeOutPayloadHash && existingClosed.timeOutPayloadHash !== payloadHash) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.IDEMPOTENCY_CONFLICT,
            message: `Idempotency key "${params.idempotencyKey}" was already used with a different Time Out payload.`,
            statusCode: 409,
          });
        }
        const recalc = await this.recalculateInternSummaries(params.internId, params.nowTimestamp);
        return {
          session: existingClosed,
          dailySummaries: recalc.dailySummaries,
          progress: recalc.progress,
          idempotentReplay: true,
        };
      }

      const [existingSessions, holidays] = await Promise.all([
        this.deps.attendance.listSessionsByIntern(params.internId),
        this.deps.holidays.listAll(),
      ]);

      const validation = validateTimeOut({
        existingSessions,
        nowTimestamp: params.nowTimestamp,
        holidays,
        policy: this.policy,
      });
      if (!validation.ok) {
        throw new SheetsDataError({
          code: validation.code,
          message: validation.message,
          statusCode: 409,
          details: validation.details,
        });
      }

      const closedSession: AttendanceSession = {
        ...validation.data.activeSession,
        endTimestamp: validation.data.endTimestamp,
        durationMinutes: validation.data.durationMinutes,
        status: validation.data.resultingStatus,
        timeOutIdempotencyKey: params.idempotencyKey,
        timeOutPayloadHash: payloadHash,
        originalEndTimestamp:
          validation.data.activeSession.originalEndTimestamp ?? validation.data.endTimestamp,
        updatedAt: params.nowTimestamp,
      };

      // Authoritative-first write
      await this.deps.attendance.updateSession(closedSession);

      // Derived summaries recalculated from authoritative sessions
      const recalc = await this.recalculateInternSummaries(params.internId, params.nowTimestamp);

      return {
        session: closedSession,
        dailySummaries: recalc.dailySummaries,
        progress: recalc.progress,
        idempotentReplay: false,
      };
    });
  }

  public async applySupervisorAdjustment(params: {
    internId: string;
    targetSessionId?: string | null;
    actionType: AuditActionType;
    patch: SupervisorAdjustmentPatch;
    reason: string;
    actor: ActorContext;
    idempotencyKey: string;
    nowTimestamp: string;
    relatedRequestId?: string | null;
  }): Promise<SupervisorAdjustmentResult> {
    return this.deps.locks.withInternLock(params.internId, async () =>
      this.applySupervisorAdjustmentUnlocked(params),
    );
  }

  /**
   * Internal helper that MUST execute only while `withInternLock(params.internId)`
   * is already held by the caller (`applySupervisorAdjustment` or `reviewCorrectionRequest`).
   * Separating lock ownership prevents non-reentrant lock deadlocks while maintaining
   * a strict lock hierarchy: `intern:${internId}` -> `named:tab:daily_summary`.
   */
  private async applySupervisorAdjustmentUnlocked(params: {
    internId: string;
    targetSessionId?: string | null;
    actionType: AuditActionType;
    patch: SupervisorAdjustmentPatch;
    reason: string;
    actor: ActorContext;
    idempotencyKey: string;
    nowTimestamp: string;
    relatedRequestId?: string | null;
  }): Promise<SupervisorAdjustmentResult> {
      const payloadHash = computePayloadHash({
        op: "SUPERVISOR_ADJUSTMENT",
        internId: params.internId,
        targetSessionId: params.targetSessionId ?? null,
        actionType: params.actionType,
        patch: params.patch,
        reason: params.reason.trim(),
      });

      // Persistent restart-safe Write-Ahead Audit Log (WAL) idempotency check
      const existingAudit = await this.deps.auditLogs.findByIdempotencyKey(params.idempotencyKey);
      if (existingAudit) {
        if (existingAudit.payloadHash && existingAudit.payloadHash !== payloadHash) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.IDEMPOTENCY_CONFLICT,
            message: `Idempotency key "${params.idempotencyKey}" was already used with a different adjustment payload.`,
            statusCode: 409,
          });
        }
        // Crash recovery with expected before-state verification:
        // Never overwrite a newer successful mutation (Adjustment B) if Adjustment A crashed before applying.
        const expectedBefore = JSON.parse(existingAudit.beforeJson) as AttendanceSession | null;
        const plannedSession = JSON.parse(existingAudit.afterJson) as AttendanceSession;
        const sessions = await this.deps.attendance.listSessionsByIntern(params.internId);
        const currentSession = sessions.find((s) => s.sessionId === plannedSession.sessionId);

        if (!currentSession) {
          if (expectedBefore !== null) {
            throw new SheetsDataError({
              code: API_ERROR_CODES.IDEMPOTENCY_CONFLICT,
              message: `Session "${plannedSession.sessionId}" no longer exists; refusing to replay stale adjustment.`,
              statusCode: 409,
            });
          }
          await this.deps.attendance.appendSession(plannedSession);
        } else if (
          canonicalSessionFingerprint(currentSession) ===
          canonicalSessionFingerprint(plannedSession)
        ) {
          // Exact planned after-state already persisted — safe idempotent replay
        } else if (
          expectedBefore !== null &&
          canonicalSessionFingerprint(currentSession) ===
            canonicalSessionFingerprint(expectedBefore)
        ) {
          // Exact expected before-state still intact (immune to same-timestamp collisions) — finish applying
          await this.deps.attendance.updateSession(plannedSession);
        } else {
          // Newer mutation (Adjustment B) superseded expectedBefore — refuse silent overwrite!
          throw new SheetsDataError({
            code: API_ERROR_CODES.IDEMPOTENCY_CONFLICT,
            message: `Conflict detected: session "${plannedSession.sessionId}" was modified by a newer adjustment since this operation was initiated.`,
            statusCode: 409,
          });
        }
        const recalc = await this.recalculateInternSummaries(params.internId, params.nowTimestamp);
        return {
          session: plannedSession,
          auditLog: existingAudit,
          dailySummaries: recalc.dailySummaries,
          progress: recalc.progress,
          idempotentReplay: true,
        };
      }

      const existingSessions = await this.deps.attendance.listSessionsByIntern(params.internId);
      const targetSession = params.targetSessionId
        ? (existingSessions.find((s) => s.sessionId === params.targetSessionId) ?? null)
        : null;

      if (params.targetSessionId && !targetSession) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.NOT_FOUND,
          message: `Session "${params.targetSessionId}" not found for intern "${params.internId}".`,
          statusCode: 404,
        });
      }

      // Authoritative server-side status transition enforcement (Phase 8C.4)
      let effectivePatch = params.patch;
      if (targetSession) {
        if (targetSession.status === "VOIDED") {
          throw new SheetsDataError({
            code: API_ERROR_CODES.VALIDATION_ERROR,
            message: "Voided attendance sessions are immutable and cannot be edited or restored.",
            statusCode: 400,
          });
        }

        if (
          params.actionType === "APPROVE_NON_WORKING_DAY" ||
          params.actionType === "REJECT_NON_WORKING_DAY"
        ) {
          if (targetSession.status !== "PENDING_APPROVAL") {
            throw new SheetsDataError({
              code: API_ERROR_CODES.VALIDATION_ERROR,
              message: `${params.actionType} is only permitted for PENDING_APPROVAL non-working-day sessions.`,
              statusCode: 400,
            });
          }
          effectivePatch = {
            ...params.patch,
            status: params.actionType === "APPROVE_NON_WORKING_DAY" ? "ADJUSTED" : "REJECTED",
          };
        } else if (params.actionType === "RESOLVE_FLAGGED") {
          const isOpenOrFlagged =
            targetSession.endTimestamp === null &&
            (targetSession.status === "FLAGGED_MISSING_OUT" || targetSession.status === "ACTIVE");
          if (!isOpenOrFlagged) {
            throw new SheetsDataError({
              code: API_ERROR_CODES.VALIDATION_ERROR,
              message:
                "RESOLVE_FLAGGED is only permitted for open ACTIVE or FLAGGED_MISSING_OUT sessions without a Time Out.",
              statusCode: 400,
            });
          }
        } else if (params.actionType === "VOID_SESSION") {
          effectivePatch = {
            ...params.patch,
            status: "VOIDED",
          };
        } else if (params.actionType === "EDIT_SESSION") {
          if (targetSession.status === "PENDING_APPROVAL") {
            throw new SheetsDataError({
              code: API_ERROR_CODES.VALIDATION_ERROR,
              message:
                "Pending non-working-day sessions must be explicitly approved or rejected rather than edited via EDIT_SESSION.",
              statusCode: 400,
            });
          }
          if (targetSession.status === "REJECTED") {
            throw new SheetsDataError({
              code: API_ERROR_CODES.VALIDATION_ERROR,
              message: "Rejected non-working-day sessions cannot be edited into credited sessions.",
              statusCode: 400,
            });
          }
        }
      }

      const validation = validateSupervisorAdjustment({
        targetSession,
        patch: effectivePatch,
        existingSessions,
        reason: params.reason,
        policy: this.policy,
      });
      if (!validation.ok) {
        throw new SheetsDataError({
          code: validation.code,
          message: validation.message,
          statusCode: 400,
          details: validation.details,
        });
      }

      const savedSession: AttendanceSession = targetSession
        ? {
            ...targetSession,
            attendanceDate: validation.data.attendanceDate,
            startTimestamp: validation.data.startTimestamp,
            endTimestamp: validation.data.endTimestamp,
            durationMinutes: validation.data.durationMinutes,
            status: validation.data.status,
            remarks: validation.data.remarks,
            updatedAt: params.nowTimestamp,
          }
        : {
            sessionId: this.nextId("SES"),
            internId: params.internId,
            attendanceDate: validation.data.attendanceDate,
            startTimestamp: validation.data.startTimestamp,
            endTimestamp: validation.data.endTimestamp,
            durationMinutes: validation.data.durationMinutes,
            source: params.relatedRequestId ? "CORRECTION_APPROVAL" : "SUPERVISOR_MANUAL",
            status: validation.data.status,
            remarks: validation.data.remarks,
            idempotencyKey: params.idempotencyKey,
            payloadHash,
            timeOutIdempotencyKey: null,
            timeOutPayloadHash: null,
            originalStartTimestamp: validation.data.startTimestamp,
            originalEndTimestamp: validation.data.endTimestamp,
            createdAt: params.nowTimestamp,
            updatedAt: params.nowTimestamp,
          };

      // Write-Ahead Audit Log FIRST so original beforeJson is permanently preserved
      // before Attendance Sessions is mutated; retries after crash never fabricate beforeJson.
      const auditLog: AdjustmentLog = {
        logId: this.nextId("AUD"),
        sessionId: savedSession.sessionId,
        internId: params.internId,
        relatedRequestId: params.relatedRequestId ?? null,
        actionType: params.actionType,
        beforeJson: JSON.stringify(targetSession ?? null),
        afterJson: JSON.stringify(savedSession),
        reason: params.reason.trim(),
        actorUserId: params.actor.userId,
        actorName: params.actor.fullName,
        actorRole: params.actor.role,
        idempotencyKey: params.idempotencyKey,
        payloadHash,
        createdAt: params.nowTimestamp,
      };
      await this.deps.auditLogs.append(auditLog);

      if (targetSession) {
        await this.deps.attendance.updateSession(savedSession);
      } else {
        await this.deps.attendance.appendSession(savedSession);
      }

      // Recalculate all affected dates, months, and cumulative totals
      const recalc = await this.recalculateInternSummaries(params.internId, params.nowTimestamp);

      return {
        session: savedSession,
        auditLog,
        dailySummaries: recalc.dailySummaries,
        progress: recalc.progress,
        idempotentReplay: false,
      };
  }

  public async submitCorrectionRequest(params: {
    internId: string;
    targetSessionId?: string | null;
    attendanceDate: string;
    requestType: CorrectionRequest["requestType"];
    proposedStartTimestamp?: string | null;
    proposedEndTimestamp?: string | null;
    reason: string;
    idempotencyKey: string;
    nowTimestamp: string;
  }): Promise<{ request: CorrectionRequest; idempotentReplay: boolean }> {
    return this.deps.locks.withInternLock(params.internId, async () => {
      const normalizedTargetSessionId = params.targetSessionId?.trim() || null;
      const normalizedProposedStart = params.proposedStartTimestamp ?? null;
      const normalizedProposedEnd = params.proposedEndTimestamp ?? null;
      const trimmedReason = params.reason.trim();

      const payloadHash = computePayloadHash({
        op: "CREATE_CORRECTION",
        internId: params.internId,
        targetSessionId: normalizedTargetSessionId,
        attendanceDate: params.attendanceDate,
        requestType: params.requestType,
        proposedStartTimestamp: normalizedProposedStart,
        proposedEndTimestamp: normalizedProposedEnd,
        reason: trimmedReason,
      });

      const existing = await this.deps.corrections.findByIdempotencyKey(params.idempotencyKey);
      if (existing) {
        if (existing.payloadHash && existing.payloadHash !== payloadHash) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.IDEMPOTENCY_CONFLICT,
            message: `Idempotency key "${params.idempotencyKey}" was already used with a different correction request.`,
            statusCode: 409,
          });
        }
        return { request: existing, idempotentReplay: true };
      }

      // Authoritative server-side validation for new correction requests
      if (trimmedReason.length < 10 || trimmedReason.length > 500) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: "Correction reason must be between 10 and 500 characters.",
          statusCode: 400,
        });
      }

      const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(params.attendanceDate);
      if (!dateMatch) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: "Attendance date must use valid YYYY-MM-DD format.",
          statusCode: 400,
        });
      }
      const dYear = Number(dateMatch[1]);
      const dMonth = Number(dateMatch[2]);
      const dDay = Number(dateMatch[3]);
      const calCheck = new Date(Date.UTC(dYear, dMonth - 1, dDay));
      if (
        calCheck.getUTCFullYear() !== dYear ||
        calCheck.getUTCMonth() !== dMonth - 1 ||
        calCheck.getUTCDate() !== dDay
      ) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: "Attendance date must be a valid calendar date.",
          statusCode: 400,
        });
      }

      const parseInstantMs = (ts: string): number | null => {
        const ms = Date.parse(ts);
        return Number.isFinite(ms) ? ms : null;
      };

      if (params.requestType === "ADD_MISSING_SESSION") {
        if (normalizedTargetSessionId !== null) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.VALIDATION_ERROR,
            message: "ADD_MISSING_SESSION must not specify a target session.",
            statusCode: 400,
          });
        }
        if (!normalizedProposedStart || !normalizedProposedEnd) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.VALIDATION_ERROR,
            message: "ADD_MISSING_SESSION requires both proposed start and end timestamps.",
            statusCode: 400,
          });
        }
        const startMs = parseInstantMs(normalizedProposedStart);
        const endMs = parseInstantMs(normalizedProposedEnd);
        if (startMs === null || endMs === null || endMs <= startMs) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.VALIDATION_ERROR,
            message: "Proposed end timestamp must be strictly later than proposed start timestamp.",
            statusCode: 400,
          });
        }
      } else {
        // EDIT_TIME, RESOLVE_MISSING_OUT, and REMARK_UPDATE all require an owned target session
        if (!normalizedTargetSessionId) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.VALIDATION_ERROR,
            message: `${params.requestType} requires a target session ID.`,
            statusCode: 400,
          });
        }

        const ownedSessions = await this.deps.attendance.listSessionsByIntern(params.internId);
        const targetSession =
          ownedSessions.find((s) => s.sessionId === normalizedTargetSessionId) ?? null;

        // Generic 403 FORBIDDEN for both foreign-owned and nonexistent sessions (prevents enumeration)
        if (!targetSession) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.FORBIDDEN,
            message: "You do not have permission to reference this attendance session.",
            statusCode: 403,
          });
        }

        if (targetSession.attendanceDate !== params.attendanceDate) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.VALIDATION_ERROR,
            message: "Attendance date must match the target attendance session.",
            statusCode: 400,
          });
        }

        if (targetSession.status === "VOIDED") {
          throw new SheetsDataError({
            code: API_ERROR_CODES.VALIDATION_ERROR,
            message: "Voided attendance sessions cannot be targeted by a correction request.",
            statusCode: 400,
          });
        }

        if (params.requestType === "REMARK_UPDATE") {
          if (normalizedProposedStart !== null || normalizedProposedEnd !== null) {
            throw new SheetsDataError({
              code: API_ERROR_CODES.VALIDATION_ERROR,
              message: "REMARK_UPDATE must not include proposed start or end timestamps.",
              statusCode: 400,
            });
          }
        } else if (params.requestType === "RESOLVE_MISSING_OUT") {
          const isOpenOrFlaggedMissingOut =
            targetSession.endTimestamp === null &&
            (targetSession.status === "FLAGGED_MISSING_OUT" || targetSession.status === "ACTIVE");

          if (!isOpenOrFlaggedMissingOut) {
            throw new SheetsDataError({
              code: API_ERROR_CODES.VALIDATION_ERROR,
              message:
                "RESOLVE_MISSING_OUT requires an open or missing-out flagged session without a recorded Time Out.",
              statusCode: 400,
            });
          }
          if (normalizedProposedStart !== null) {
            throw new SheetsDataError({
              code: API_ERROR_CODES.VALIDATION_ERROR,
              message: "RESOLVE_MISSING_OUT must not include a proposed start timestamp.",
              statusCode: 400,
            });
          }
          if (!normalizedProposedEnd) {
            throw new SheetsDataError({
              code: API_ERROR_CODES.VALIDATION_ERROR,
              message: "RESOLVE_MISSING_OUT requires a proposed end timestamp.",
              statusCode: 400,
            });
          }
          const existingStartMs = parseInstantMs(targetSession.startTimestamp);
          const proposedEndMs = parseInstantMs(normalizedProposedEnd);
          if (existingStartMs === null || proposedEndMs === null || proposedEndMs <= existingStartMs) {
            throw new SheetsDataError({
              code: API_ERROR_CODES.VALIDATION_ERROR,
              message: "Proposed end timestamp must be strictly later than the recorded Time In.",
              statusCode: 400,
            });
          }
        } else if (params.requestType === "EDIT_TIME") {
          if (normalizedProposedStart === null && normalizedProposedEnd === null) {
            throw new SheetsDataError({
              code: API_ERROR_CODES.VALIDATION_ERROR,
              message: "EDIT_TIME requires at least one proposed start or end timestamp.",
              statusCode: 400,
            });
          }

          const existingStartMs = parseInstantMs(targetSession.startTimestamp);
          const existingEndMs = targetSession.endTimestamp
            ? parseInstantMs(targetSession.endTimestamp)
            : null;
          const proposedStartMs = normalizedProposedStart
            ? parseInstantMs(normalizedProposedStart)
            : null;
          const proposedEndMs = normalizedProposedEnd
            ? parseInstantMs(normalizedProposedEnd)
            : null;

          if (
            (normalizedProposedStart !== null && proposedStartMs === null) ||
            (normalizedProposedEnd !== null && proposedEndMs === null)
          ) {
            throw new SheetsDataError({
              code: API_ERROR_CODES.VALIDATION_ERROR,
              message: "Proposed timestamps must be valid ISO-8601 timestamps with offset.",
              statusCode: 400,
            });
          }

          const startActuallyChanged =
            proposedStartMs !== null &&
            existingStartMs !== null &&
            proposedStartMs !== existingStartMs;
          const endActuallyChanged =
            proposedEndMs !== null &&
            (existingEndMs === null || proposedEndMs !== existingEndMs);

          if (!startActuallyChanged && !endActuallyChanged) {
            throw new SheetsDataError({
              code: API_ERROR_CODES.VALIDATION_ERROR,
              message: "EDIT_TIME must modify at least one recorded timestamp.",
              statusCode: 400,
            });
          }

          const effectiveStartMs = proposedStartMs ?? existingStartMs;
          const effectiveEndMs = proposedEndMs ?? existingEndMs;
          if (
            effectiveStartMs === null ||
            (effectiveEndMs !== null && effectiveEndMs <= effectiveStartMs)
          ) {
            throw new SheetsDataError({
              code: API_ERROR_CODES.VALIDATION_ERROR,
              message: "Effective end timestamp must be strictly later than effective start timestamp.",
              statusCode: 400,
            });
          }
        }
      }

      const request: CorrectionRequest = {
        requestId: this.nextId("COR"),
        internId: params.internId,
        targetSessionId: normalizedTargetSessionId,
        attendanceDate: params.attendanceDate,
        requestType: params.requestType,
        proposedStartTimestamp: normalizedProposedStart,
        proposedEndTimestamp: normalizedProposedEnd,
        reason: trimmedReason,
        status: "PENDING",
        reviewedBy: null,
        reviewNotes: null,
        idempotencyKey: params.idempotencyKey,
        payloadHash,
        reviewIdempotencyKey: null,
        reviewPayloadHash: null,
        createdAt: params.nowTimestamp,
        reviewedAt: null,
      };

      await this.deps.corrections.create(request);
      return { request, idempotentReplay: false };
    });
  }

  public async reviewCorrectionRequest(params: {
    requestId: string;
    decision: "APPROVED" | "REJECTED";
    reviewNotes: string;
    actor: ActorContext;
    idempotencyKey: string;
    nowTimestamp: string;
  }): Promise<{
    request: CorrectionRequest;
    adjustment?: SupervisorAdjustmentResult;
    idempotentReplay: boolean;
  }> {
    // Initial lookup solely to identify internId for lock acquisition.
    // All authoritative state checks and mutations occur strictly inside `withInternLock(internId)`.
    const initialRequest = await this.deps.corrections.findById(params.requestId);
    if (!initialRequest) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.NOT_FOUND,
        message: `Correction request "${params.requestId}" not found.`,
        statusCode: 404,
      });
    }

    return this.deps.locks.withInternLock(initialRequest.internId, async () => {
      const payloadHash = computePayloadHash({
        op: "REVIEW_CORRECTION",
        requestId: params.requestId,
        decision: params.decision,
        reviewNotes: params.reviewNotes.trim(),
        actorUserId: params.actor.userId,
      });

      const existingByReviewKey = await this.deps.corrections.findByReviewIdempotencyKey(
        params.idempotencyKey,
      );
      if (existingByReviewKey) {
        if (
          existingByReviewKey.reviewPayloadHash &&
          existingByReviewKey.reviewPayloadHash !== payloadHash
        ) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.IDEMPOTENCY_CONFLICT,
            message: `Review idempotency key "${params.idempotencyKey}" was already used with a different decision or payload.`,
            statusCode: 409,
          });
        }
        return { request: existingByReviewKey, idempotentReplay: true };
      }

      // Authoritative re-read inside the held per-intern lock
      const request = await this.deps.corrections.findById(params.requestId);
      if (!request) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.NOT_FOUND,
          message: `Correction request "${params.requestId}" not found.`,
          statusCode: 404,
        });
      }

      if (request.status !== "PENDING") {
        throw new SheetsDataError({
          code: API_ERROR_CODES.VALIDATION_ERROR,
          message: `Correction request "${params.requestId}" has already been ${request.status}.`,
          statusCode: 409,
        });
      }

      // Partial-write recovery guard: inspect WAL Adjustment Logs for any incomplete approval
      // whose attendance adjustment succeeded before `corrections.update()` failed.
      const internAuditLogs = await this.deps.auditLogs.listByIntern(request.internId);
      const pendingRecoveryAudit = internAuditLogs.find(
        (log) => log.relatedRequestId === request.requestId,
      );
      const expectedAdjKey = `${params.idempotencyKey}:adj`;

      if (pendingRecoveryAudit) {
        const isSameApprovalRetry =
          params.decision === "APPROVED" &&
          pendingRecoveryAudit.idempotencyKey === expectedAdjKey &&
          pendingRecoveryAudit.actorUserId === params.actor.userId;

        if (!isSameApprovalRetry) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.IDEMPOTENCY_CONFLICT,
            message: `An incomplete approval adjustment is already recorded for correction request "${request.requestId}"; retry the original review operation to complete recovery.`,
            statusCode: 409,
          });
        }
      }

      let adjustment: SupervisorAdjustmentResult | undefined;
      if (params.decision === "APPROVED") {
        const actionType: AuditActionType =
          request.requestType === "ADD_MISSING_SESSION"
            ? "ADD_SESSION"
            : request.requestType === "RESOLVE_MISSING_OUT"
              ? "RESOLVE_FLAGGED"
              : "EDIT_SESSION";

        adjustment = await this.applySupervisorAdjustmentUnlocked({
          internId: request.internId,
          targetSessionId: request.targetSessionId,
          actionType,
          patch: {
            attendanceDate: request.attendanceDate,
            startTimestamp: request.proposedStartTimestamp ?? undefined,
            endTimestamp: request.proposedEndTimestamp ?? undefined,
            status: "ADJUSTED",
            remarks: params.reviewNotes.trim(),
          },
          reason: `Correction ${request.requestId} approved: ${params.reviewNotes.trim()}`,
          actor: params.actor,
          idempotencyKey: expectedAdjKey,
          nowTimestamp: params.nowTimestamp,
          relatedRequestId: request.requestId,
        });
      }

      const updated: CorrectionRequest = {
        ...request,
        status: params.decision,
        reviewedBy: params.actor.userId,
        reviewNotes: params.reviewNotes.trim(),
        reviewIdempotencyKey: params.idempotencyKey,
        reviewPayloadHash: payloadHash,
        reviewedAt: params.nowTimestamp,
      };
      await this.deps.corrections.update(updated);

      return {
        request: updated,
        adjustment,
        idempotentReplay: Boolean(pendingRecoveryAudit),
      };
    });
  }
}
