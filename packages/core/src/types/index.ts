export type UserRole = "INTERN" | "SUPERVISOR" | "ADMIN";
export type AccountStatus = "ACTIVE" | "COMPLETED" | "INACTIVE";
/**
 * Restricted, least-privilege capabilities that may be explicitly granted
 * alongside a primary role (e.g. an INTERN granted ONBOARDING_REVIEW keeps
 * personal attendance access without being promoted to ADMIN).
 */
export type AccountPermission = "ONBOARDING_REVIEW";

export type ShiftState = "OFF_DUTY" | "WORKING" | "ON_BREAK" | "PAUSED" | "CLOSED";

export type AttendancePolicyVersion =
  | "LEGACY_FIXED_BREAK_V1"
  | "FLEXIBLE_SHIFT_V1"
  | "TOKIMORI_FLEXIBLE_V2";

export type BreakType = "LB" | "B1" | "B2";

export type BreakOverflowBucket = BreakType | "EXCESS";

export type ShiftEventType =
  | "TIME_IN"
  | "TIME_OUT"
  | "BREAK_OUT"
  | "LUNCH_BREAK_OUT"
  | "BREAK_1_OUT"
  | "BREAK_2_OUT"
  | "BREAK_IN"
  | "SESSION_PAUSE"
  | "SESSION_RESUME";

export type RegistrationRequestStatus = "PENDING" | "APPROVED" | "DENIED";
export type RegistrationNotificationState = "QUEUED" | "SENT" | "FAILED";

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
  /** Explicit least-privilege capabilities (e.g. ONBOARDING_REVIEW); never inferred from Discord roles. */
  permissions?: readonly AccountPermission[];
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

export type AdminAuditEntityType = "USER" | "HOLIDAY_CALENDAR" | "REGISTRATION_REQUEST";

export type AdminAuditAction =
  | "USER_CREATE"
  | "USER_UPDATE"
  | "ROLE_CHANGE"
  | "PERMISSION_CHANGE"
  | "SUPERVISOR_REASSIGN"
  | "STATUS_CHANGE"
  | "REQUIRED_MINUTES_CHANGE"
  | "IDENTITY_REMAP"
  | "HOLIDAY_CALENDAR_REPLACE"
  | "REGISTRATION_APPROVE"
  | "REGISTRATION_DENY"
  | "REGISTRATION_ACTIVATE";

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

export interface ShiftEvent {
  eventId: string;
  shiftId: string;
  internId: string;
  /** Official rounded TIME_IN calendar date in Asia/Manila (YYYY-MM-DD); preserved across midnight. */
  attributionDate: string;
  eventType: ShiftEventType;
  /** Actual authoritative server-accepted event timestamp (ISO-8601). Never overwritten. */
  eventTimestamp: string;
  /** Official rounded attendance timestamp for TIME_IN / TIME_OUT (Asia/Manila +08:00). Null/omitted for break/pause events. */
  officialTimestamp?: string | null;
  /** Explicit break type for break-start events (`LB`, `B1`, `B2`). */
  breakType?: BreakType | null;
  /** Policy version recorded on shift creation to prevent silent historical recalculation. */
  policyVersion?: AttendancePolicyVersion;
  resultingState: ShiftState;
  source: SessionSource;
  idempotencyKey: string;
  notes: string;
  createdAt: string;
}

export interface ShiftInterval {
  kind: "WORKING" | "ON_BREAK" | "PAUSED";
  breakType?: BreakType | null;
  startTimestamp: string;
  endTimestamp: string | null;
  durationSeconds: number;
}

export interface BreakAllowanceBreakdown {
  lbAllowanceSeconds: number;
  lbConsumedSeconds: number;
  lbRemainingSeconds: number;
  b1AllowanceSeconds: number;
  b1ConsumedSeconds: number;
  b1RemainingSeconds: number;
  b2AllowanceSeconds: number;
  b2ConsumedSeconds: number;
  b2RemainingSeconds: number;
  totalAllowanceSeconds: number;
  totalConsumedSeconds: number;
  totalRemainingSeconds: number;
  excessBreakSeconds: number;
}

export interface BreakEligibilityStatus {
  b1Available: boolean;
  b1Reason: string | null;
  b2Available: boolean;
  b2Reason: string | null;
  lbAvailable: boolean;
  lbReason: string | null;
  secondsUntilB1Unlock: number;
  secondsUntilLbUnlock: number;
}

export interface ShiftSnapshot {
  shiftId: string;
  internId: string;
  attributionDate: string;
  policyVersion: AttendancePolicyVersion;
  state: ShiftState;
  /** Actual authoritative Time In timestamp (preserved for auditability). */
  timeInTimestamp: string;
  /** Official rounded Time In timestamp in Asia/Manila (+08:00). Under v1 equals timeInTimestamp. */
  officialTimeInTimestamp: string;
  /** Actual authoritative Time Out timestamp (null while shift is open). */
  timeOutTimestamp: string | null;
  /** Official rounded Time Out timestamp in Asia/Manila (+08:00), or null while open. */
  officialTimeOutTimestamp: string | null;
  lastEventTimestamp: string;
  isOvernight: boolean;
  /** True when officialTimeInTimestamp > now (actual click rounded forward). Active work is 0, never negative. */
  awaitingOfficialStart: boolean;
  secondsUntilOfficialStart: number;
  requiresSupervisorApproval: boolean;
  activeWorkSeconds: number;
  remainingWorkSeconds: number;
  excessWorkSeconds: number;
  breakSeconds: number;
  remainingBreakSeconds: number;
  excessBreakSeconds: number;
  /** Structured 3-component break allowance breakdown (LB 30m, B1 15m, B2 15m). */
  breaks: BreakAllowanceBreakdown;
  /** Current break eligibility derived from cumulative active work and B1 exhaustion. */
  breakEligibility: BreakEligibilityStatus;
  /** Currently active break type when state === "ON_BREAK" (`LB`, `B1`, `B2`, or null for legacy v1). */
  activeBreakType: BreakType | null;
  /** Active overflow bucket currently being consumed during an open break (`LB`, `B1`, `B2`, `EXCESS`, or null). */
  activeOverflowBucket: BreakOverflowBucket | null;
  /** Elapsed seconds of the current open break segment (0 when not ON_BREAK). */
  activeBreakElapsedSeconds: number;
  /** Remaining eligible allowance seconds before current open break enters EXCESS_BREAK. */
  activeBreakRemainingBeforeExcessSeconds: number;
  pausedSeconds: number;
  creditedSeconds: number;
  /** Integer minutes derived once from total seconds (no per-segment rounding drift). */
  renderedMinutes: number;
  breakMinutes: number;
  excessBreakMinutes: number;
  pausedMinutes: number;
  creditedMinutes: number;
  excessWorkMinutes: number;
  targetMet: boolean;
  expectedCompletionTimestamp: string | null;
  intervals: ShiftInterval[];
  events: ShiftEvent[];
}

export interface RegistrationRequest {
  requestId: string;
  discordUserId: string;
  discordUsername: string;
  guildNickname: string;
  guildId: string;
  matchedRoleIds: string[];
  status: RegistrationRequestStatus;
  notificationState: RegistrationNotificationState;
  discordMessageId: string | null;
  discordChannelId: string | null;
  proposedFullName: string;
  proposedTeam: string;
  proposedSchool: string;
  proposedCourse: string;
  proposedStartDate: string;
  proposedRequiredMinutes: number;
  proposedSupervisorId: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewNotes: string | null;
  createdAt: string;
  updatedAt: string;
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
