import crypto from "node:crypto";
import {
  API_ERROR_CODES,
  SHEET_TABS,
  type AdminAuditAction,
  type AdminAuditEntityType,
  type AdminAuditEvent,
  type AdminAuditOperationState,
  type AdminAuditRepository,
  type AttendanceSession,
  type DailySummary,
  type HolidayEntry,
  type InternProfile,
} from "@hiraiya/core";
import type { SheetsTransport } from "./client";
import { SheetsDataError } from "./errors";
import { escapeSpreadsheetCell, unescapeSpreadsheetCell } from "./sanitize";
import { SHEET_SCHEMAS, getTabFullRange, validateSheetHeaders } from "./schema";

function cell(row: string[], idx: number): string {
  return unescapeSpreadsheetCell(row[idx] ?? "").trim();
}

function maskDiscordId(id: string): string {
  const trimmed = id.trim();
  if (trimmed.length <= 4) return "***";
  return `***${trimmed.slice(-4)}`;
}

/**
 * Deterministic SHA-256 content+timestamp revision token for an InternProfile.
 * Prevents same-millisecond timestamp collisions on rapid consecutive updates.
 */
export function computeUserRevision(user: InternProfile): string {
  const canonical = JSON.stringify({
    internId: user.internId,
    discordUserId: user.discordUserId,
    fullName: user.fullName,
    email: user.email ?? "",
    school: user.school,
    course: user.course,
    team: user.team,
    role: user.role,
    canEditAttendance: user.canEditAttendance,
    permissions: [...(user.permissions ?? [])].sort(),
    supervisorId: user.supervisorId ?? "",
    supervisorName: user.supervisorName,
    requiredMinutes: user.requiredMinutes,
    startDate: user.startDate,
    status: user.status,
    updatedAt: user.updatedAt,
  });
  return crypto.createHash("sha256").update(canonical).digest("hex").slice(0, 24);
}

/**
 * Deterministic SHA-256 revision token for the full Holiday calendar.
 */
export function computeCalendarRevision(holidays: readonly HolidayEntry[]): string {
  const sorted = [...holidays]
    .map((h) => ({
      holidayDate: h.holidayDate,
      name: h.name,
      type: h.type,
      notes: h.notes ?? "",
      updatedBy: h.updatedBy ?? "",
      updatedAt: h.updatedAt ?? "",
    }))
    .sort((a, b) => a.holidayDate.localeCompare(b.holidayDate));
  return crypto.createHash("sha256").update(JSON.stringify(sorted)).digest("hex").slice(0, 24);
}

/**
 * Computes a deterministic SHA-256 hash of a canonical administrative mutation payload
 * for persistent idempotency conflict detection.
 */
export function computeAdminPayloadHash(payload: unknown): string {
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

/**
 * Privacy-safe user snapshot for Admin Audit Logs.
 * Explicitly excludes raw email, raw Discord snowflake, credentials, tokens, and cookies.
 */
export function buildPrivacySafeUserSnapshot(
  user: InternProfile | null,
): Record<string, unknown> | null {
  if (!user) return null;
  return {
    internId: user.internId,
    discordUserIdMasked: maskDiscordId(user.discordUserId),
    fullName: user.fullName,
    school: user.school,
    course: user.course,
    team: user.team,
    role: user.role,
    canEditAttendance: user.canEditAttendance,
    permissions: [...(user.permissions ?? [])].sort(),
    supervisorId: user.supervisorId ?? null,
    supervisorName: user.supervisorName,
    requiredMinutes: user.requiredMinutes,
    startDate: user.startDate,
    status: user.status,
  };
}

export function classifyUserAdminAction(
  before: InternProfile | null,
  after: InternProfile,
): AdminAuditAction {
  if (!before) return "USER_CREATE";
  if (before.role !== after.role) return "ROLE_CHANGE";
  const prevPerms = [...(before.permissions ?? [])].sort().join(",");
  const nextPerms = [...(after.permissions ?? [])].sort().join(",");
  if (before.canEditAttendance !== after.canEditAttendance || prevPerms !== nextPerms) {
    return "PERMISSION_CHANGE";
  }
  if (before.status !== after.status) return "STATUS_CHANGE";
  if ((before.supervisorId ?? "") !== (after.supervisorId ?? "")) return "SUPERVISOR_REASSIGN";
  if (before.requiredMinutes !== after.requiredMinutes) return "REQUIRED_MINUTES_CHANGE";
  if (before.discordUserId !== after.discordUserId) return "IDENTITY_REMAP";
  return "USER_UPDATE";
}

/**
 * Append-only Google Sheets repository for the 8th tab (`Admin Audit Logs`).
 *
 * Security & Recovery Guarantees:
 * - Fails CLOSED (`STORAGE_UNAVAILABLE` / `SHEETS_SCHEMA_MISMATCH`) if the tab
 *   is missing or headers do not match `SHEET_SCHEMAS[SHEET_TABS.ADMIN_AUDIT_LOGS]`.
 * - Applies formula-injection neutralization (`sanitizeCellForSheet`) on all text cells.
 * - Supports explicit operation-state journal entries (`PREPARED`, `APPLIED`, `FAILED`,
 *   `RECONCILED`) so an incomplete operation is never misread as completed.
 */
export class SheetsAdminAuditRepository implements AdminAuditRepository {
  private readonly tab = SHEET_TABS.ADMIN_AUDIT_LOGS;
  private readonly range = getTabFullRange(SHEET_TABS.ADMIN_AUDIT_LOGS);

  constructor(private readonly transport: SheetsTransport) {}

  public async verifyAvailable(): Promise<void> {
    const rows = await this.transport.getValues(this.range);
    if (rows.length === 0 || !rows[0] || rows[0].length === 0) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message:
          'Mandatory "Admin Audit Logs" tab is missing or uninitialized. Privileged administrative mutations are blocked until the 8-tab migration is applied.',
        statusCode: 503,
      });
    }
    validateSheetHeaders(this.tab, rows[0]);
  }

  public async listAll(): Promise<AdminAuditEvent[]> {
    const rows = await this.transport.getValues(this.range);
    if (rows.length === 0) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message: 'Mandatory "Admin Audit Logs" tab is missing or uninitialized.',
        statusCode: 503,
      });
    }
    validateSheetHeaders(this.tab, rows[0]);

    const events: AdminAuditEvent[] = [];
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.every((c) => !c || !c.trim())) continue;
      events.push({
        eventId: cell(r, 0),
        operationId: cell(r, 1),
        operationState: (cell(r, 2) || "APPLIED") as AdminAuditOperationState,
        actorUserId: cell(r, 3),
        entityType: (cell(r, 4) || "USER") as AdminAuditEntityType,
        entityId: cell(r, 5),
        action: (cell(r, 6) || "USER_UPDATE") as AdminAuditAction,
        beforeJson: cell(r, 7),
        afterJson: cell(r, 8),
        reason: cell(r, 9),
        idempotencyKey: cell(r, 10) || null,
        payloadHash: cell(r, 11) || null,
        createdAt: cell(r, 12),
      });
    }
    return events;
  }

  public async findByIdempotencyKey(key: string): Promise<AdminAuditEvent[]> {
    const trimmed = key.trim();
    if (!trimmed) return [];
    const all = await this.listAll();
    return all.filter((e) => e.idempotencyKey === trimmed);
  }

  public async append(event: AdminAuditEvent): Promise<AdminAuditEvent> {
    await this.verifyAvailable();
    const row = [
      escapeSpreadsheetCell(event.eventId),
      escapeSpreadsheetCell(event.operationId),
      escapeSpreadsheetCell(event.operationState),
      escapeSpreadsheetCell(event.actorUserId),
      escapeSpreadsheetCell(event.entityType),
      escapeSpreadsheetCell(event.entityId),
      escapeSpreadsheetCell(event.action),
      escapeSpreadsheetCell(event.beforeJson),
      escapeSpreadsheetCell(event.afterJson),
      escapeSpreadsheetCell(event.reason),
      escapeSpreadsheetCell(event.idempotencyKey ?? ""),
      escapeSpreadsheetCell(event.payloadHash ?? ""),
      escapeSpreadsheetCell(event.createdAt),
    ];
    if (row.length !== SHEET_SCHEMAS[this.tab].length) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.SHEETS_SCHEMA_MISMATCH,
        message: "Admin Audit Logs row length mismatch.",
        statusCode: 500,
      });
    }
    await this.transport.appendRow(this.range, row);
    return event;
  }
}

/**
 * Pure proposal evaluator for Management Decision M-02 (Historical Holiday Protection).
 *
 * NOTE: Strictly NOT enabled on live `PUT /api/admin/holidays` until Management Decision
 * M-02 is formally approved. Evaluates whether a proposed calendar diff touches any
 * past or same-day date with existing attendance sessions (including open/pending sessions
 * or sessions lacking a Daily Summary row).
 */
export interface HistoricalHolidayImpactFinding {
  readonly holidayDate: string;
  readonly changeKind: "ADDED" | "REMOVED" | "TYPE_CHANGED";
  readonly affectedSessionCount: number;
  readonly affectedSummaryCount: number;
  readonly hasOpenOrPendingSessions: boolean;
  readonly isSameDay: boolean;
}

export function evaluateProposedHistoricalHolidayImpact(params: {
  readonly existingHolidays: readonly HolidayEntry[];
  readonly proposedHolidays: readonly HolidayEntry[];
  readonly allSessions: readonly AttendanceSession[];
  readonly allSummaries: readonly DailySummary[];
  readonly todayManilaYmd: string;
}): readonly HistoricalHolidayImpactFinding[] {
  const prevMap = new Map(params.existingHolidays.map((h) => [h.holidayDate, h]));
  const nextMap = new Map(params.proposedHolidays.map((h) => [h.holidayDate, h]));
  const allDates = new Set<string>([...prevMap.keys(), ...nextMap.keys()]);

  const findings: HistoricalHolidayImpactFinding[] = [];
  for (const date of Array.from(allDates).sort()) {
    const prev = prevMap.get(date);
    const next = nextMap.get(date);
    let changeKind: HistoricalHolidayImpactFinding["changeKind"] | null = null;
    if (!prev && next) changeKind = "ADDED";
    else if (prev && !next) changeKind = "REMOVED";
    else if (prev && next && prev.type !== next.type) changeKind = "TYPE_CHANGED";

    if (!changeKind) continue;
    // Only past or same-day changes can impact historical/in-flight attendance
    if (date > params.todayManilaYmd) continue;

    const matchingSessions = params.allSessions.filter(
      (s) => s.attendanceDate === date && s.status !== "VOIDED",
    );
    const matchingSummaries = params.allSummaries.filter((d) => d.attendanceDate === date);
    if (matchingSessions.length === 0 && matchingSummaries.length === 0) continue;

    const hasOpenOrPendingSessions = matchingSessions.some(
      (s) =>
        s.status === "ACTIVE" ||
        s.status === "PENDING_APPROVAL" ||
        s.status === "FLAGGED_MISSING_OUT",
    );

    findings.push({
      holidayDate: date,
      changeKind,
      affectedSessionCount: matchingSessions.length,
      affectedSummaryCount: matchingSummaries.length,
      hasOpenOrPendingSessions,
      isSameDay: date === params.todayManilaYmd,
    });
  }

  return findings;
}
