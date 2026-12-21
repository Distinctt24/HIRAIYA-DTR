export type UserRole = "INTERN" | "SUPERVISOR" | "ADMIN";
export type AccountStatus = "ACTIVE" | "COMPLETED" | "INACTIVE";

export type SessionSource = "DISCORD" | "SUPERVISOR_MANUAL" | "CORRECTION_APPROVAL";
export type SessionStatus =
  | "ACTIVE"
  | "COMPLETED"
  | "PENDING_APPROVAL"
  | "FLAGGED_MISSING_OUT"
  | "ADJUSTED"
  | "REJECTED"
  | "VOIDED";

export type CorrectionRequestType =
  | "EDIT_TIME"
  | "ADD_MISSING_SESSION"
  | "RESOLVE_MISSING_OUT"
  | "REMARK_UPDATE";

export type CorrectionRequestStatus = "PENDING" | "APPROVED" | "REJECTED";

export type AuditActionType =
  | "EDIT_SESSION"
  | "ADD_SESSION"
  | "RESOLVE_FLAGGED"
  | "APPROVE_NON_WORKING_DAY"
  | "REJECT_NON_WORKING_DAY"
  | "VOID_SESSION";

export interface InternProfile {
  internId: string;
  discordUserId: string;
  fullName: string;
  email?: string;
  school: string;
  course: string;
  team: string;
  role: UserRole;
  /** Explicit supervisor edit authority flag (Admin never inherits this automatically). */
  canEditAttendance: boolean;
  supervisorId?: string;
  supervisorName: string;
  /** Stored in integer minutes (default 29,160 = 486h). */
  requiredMinutes: number;
  startDate: string; // YYYY-MM-DD
  status: AccountStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AttendanceSession {
  sessionId: string;
  internId: string;
  attendanceDate: string; // YYYY-MM-DD (Asia/Manila)
  startTimestamp: string; // ISO-8601 +08:00
  endTimestamp: string | null; // ISO-8601 +08:00
  /** Integer minutes, null while ACTIVE or FLAGGED_MISSING_OUT. */
  durationMinutes: number | null;
  source: SessionSource;
  status: SessionStatus;
  remarks: string;
  idempotencyKey: string;
  /** Optional independent idempotency key for Time Out on the same session. */
  timeOutIdempotencyKey?: string | null;
  /** SHA-256 payload hash for conflict detection on idempotent creation retries. */
  payloadHash?: string | null;
  /** SHA-256 payload hash for conflict detection on idempotent time-out retries. */
  timeOutPayloadHash?: string | null;
  /** Immutable original values preserved for auditability. */
  originalStartTimestamp: string;
  originalEndTimestamp: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DailySummary {
  summaryId: string;
  internId: string;
  attendanceDate: string; // YYYY-MM-DD
  monthKey: string; // YYYY-MM
  completedSessionCount: number;
  pendingSessionCount: number;
  flaggedSessionCount: number;
  rejectedSessionCount: number;
  /** All time fields are integer minutes. */
  totalRenderedMinutes: number;
  pendingRenderedMinutes: number;
  breakDeductionMinutes: number;
  creditedMinutes: number;
  excessMinutes: number;
  isWeekend: boolean;
  isHoliday: boolean;
  dailyRemarks: string;
  recalculatedAt: string;
}

export interface MonthlySummary {
  internId: string;
  monthKey: string; // YYYY-MM
  workingDaysLogged: number;
  completedSessionCount: number;
  pendingSessionCount: number;
  flaggedSessionCount: number;
  totalRenderedMinutes: number;
  totalBreakDeductionMinutes: number;
  totalCreditedMinutes: number;
  totalExcessMinutes: number;
  dailySummaries: DailySummary[];
}

export interface InternshipProgress {
  internId: string;
  requiredMinutes: number;
  totalCreditedMinutes: number;
  remainingMinutes: number;
  completionPercent: number; // 0.0 - 100.0
  completedDaysCount: number;
  flaggedSessionsCount: number;
  projectedCompletionDate: string | null;
  lastActivityAt: string | null;
  recalculatedAt: string;
}

export interface HolidayEntry {
  holidayDate: string; // YYYY-MM-DD
  name: string;
  type: "OFF" | "WORKING";
  notes?: string;
  updatedBy?: string;
  updatedAt?: string;
}

export interface CorrectionRequest {
  requestId: string;
  internId: string;
  targetSessionId: string | null;
  attendanceDate: string;
  requestType: CorrectionRequestType;
  proposedStartTimestamp: string | null;
  proposedEndTimestamp: string | null;
  reason: string;
  status: CorrectionRequestStatus;
  reviewedBy: string | null;
  reviewNotes: string | null;
  idempotencyKey?: string | null;
  payloadHash?: string | null;
  reviewIdempotencyKey?: string | null;
  reviewPayloadHash?: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface AdjustmentLog {
  logId: string;
  sessionId: string;
  internId: string;
  relatedRequestId: string | null;
  actionType: AuditActionType;
  beforeJson: string;
  afterJson: string;
  reason: string;
  actorUserId: string;
  actorName: string;
  actorRole: UserRole;
  idempotencyKey?: string | null;
  payloadHash?: string | null;
  createdAt: string;
}

export type AdminAuditOperationState = "PREPARED" | "APPLIED" | "FAILED" | "RECONCILED";

export type AdminAuditEntityType = "USER" | "HOLIDAY_CALENDAR";

export type AdminAuditAction =
  | "USER_CREATE"
  | "USER_UPDATE"
  | "ROLE_CHANGE"
  | "PERMISSION_CHANGE"
  | "SUPERVISOR_REASSIGN"
  | "STATUS_CHANGE"
  | "REQUIRED_MINUTES_CHANGE"
  | "IDENTITY_REMAP"
  | "HOLIDAY_CALENDAR_REPLACE";

export interface AdminAuditEvent {
  eventId: string;
  operationId: string;
  operationState: AdminAuditOperationState;
  actorUserId: string;
  entityType: AdminAuditEntityType;
  entityId: string;
  action: AdminAuditAction;
  beforeJson: string;
  afterJson: string;
  reason: string;
  idempotencyKey: string | null;
  payloadHash: string | null;
  createdAt: string;
}

export interface ApiSuccessResponse<T> {
  ok: true;
  data: T;
  meta: {
    serverTime: string;
  };
}

export interface ApiErrorResponse {
  ok: false;
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;
