import {
  API_ERROR_CODES,
  AccountStatusSchema,
  CorrectionRequestTypeSchema,
  SHEET_TABS,
  SessionSourceSchema,
  SessionStatusSchema,
  UserRoleSchema,
  isValidIsoDate,
  parseStrictTimestamp,
  type AdjustmentLog,
  type AttendanceRepository,
  type AttendanceSession,
  type AuditActionType,
  type AuditLogRepository,
  type CorrectionRepository,
  type CorrectionRequest,
  type CorrectionRequestStatus,
  type DailySummary,
  type HolidayEntry,
  type HolidayRepository,
  type InternProfile,
  type InternshipProgress,
  type UserRepository,
} from "@hiraiya/core";
import type { SheetsTransport } from "./client";
import { SheetsDataError } from "./errors";
import {
  deserializeBoolean,
  deserializeNullableInt,
  escapeSpreadsheetCell,
  serializeBoolean,
  serializeNullableInt,
  unescapeSpreadsheetCell,
} from "./sanitize";
import {
  SHEET_SCHEMAS,
  getTabFullRange,
  getTabRowRange,
  validateSheetHeaders,
  type SheetTabName,
} from "./schema";

interface IndexedRecord<T> {
  readonly rowNumber: number; // 1-based sheet row index (header is row 1)
  readonly record: T;
}

function isCompletelyEmptyRow(row: readonly string[]): boolean {
  return row.every((cell) => cell.trim() === "");
}

function requireNonEmpty(
  value: string | undefined,
  field: string,
  tab: SheetTabName,
  rowNumber: number,
): string {
  const unescaped = unescapeSpreadsheetCell(value).trim();
  if (!unescaped) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.MALFORMED_RECORD,
      message: `Missing required field "${field}" in "${tab}" at row ${rowNumber}.`,
      statusCode: 500,
    });
  }
  return unescaped;
}

function requireValidInt(
  raw: string | undefined,
  field: string,
  tab: SheetTabName,
  rowNumber: number,
): number {
  try {
    const val = deserializeNullableInt(raw);
    if (val === null || val < 0) {
      throw new RangeError("Must be a non-negative integer");
    }
    return val;
  } catch {
    throw new SheetsDataError({
      code: API_ERROR_CODES.MALFORMED_RECORD,
      message: `Invalid integer value for "${field}" in "${tab}" at row ${rowNumber}.`,
      statusCode: 500,
    });
  }
}

async function readIndexedTab<T>(
  transport: SheetsTransport,
  tab: SheetTabName,
  parseRow: (row: readonly string[], rowNumber: number) => T,
  getId: (record: T) => string,
): Promise<IndexedRecord<T>[]> {
  const rows = await transport.getValues(getTabFullRange(tab));
  validateSheetHeaders(tab, rows[0]);

  const seenIds = new Set<string>();
  const results: IndexedRecord<T>[] = [];

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row || isCompletelyEmptyRow(row)) continue;
    const rowNumber = i + 1;
    const record = parseRow(row, rowNumber);
    const id = getId(record);

    if (seenIds.has(id)) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.DUPLICATE_IDENTIFIER,
        message: `Duplicate identifier "${id}" detected in "${tab}" at row ${rowNumber}.`,
        statusCode: 500,
      });
    }
    seenIds.add(id);
    results.push({ rowNumber, record });
  }

  return results;
}

// =============================================================================
// 1. Interns Repository (Tab: Interns)
// =============================================================================

function serializePermissions(permissions?: readonly string[]): string {
  if (!permissions || permissions.length === 0) return "";
  return [...new Set(permissions)].sort().join(",");
}

function deserializePermissions(raw: string | undefined): ("ONBOARDING_REVIEW")[] | undefined {
  const cleaned = unescapeSpreadsheetCell(raw).trim();
  if (!cleaned) return undefined;
  const parsed = cleaned
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is "ONBOARDING_REVIEW" => s === "ONBOARDING_REVIEW");
  return parsed.length > 0 ? [...new Set(parsed)] : undefined;
}

function serializeIntern(p: InternProfile): string[] {
  const base = [
    escapeSpreadsheetCell(p.internId),
    escapeSpreadsheetCell(p.discordUserId),
    escapeSpreadsheetCell(p.fullName),
    escapeSpreadsheetCell(p.email ?? ""),
    escapeSpreadsheetCell(p.school),
    escapeSpreadsheetCell(p.course),
    escapeSpreadsheetCell(p.team),
    p.role,
    serializeBoolean(p.canEditAttendance),
    escapeSpreadsheetCell(p.supervisorId ?? ""),
    escapeSpreadsheetCell(p.supervisorName),
    serializeNullableInt(p.requiredMinutes),
    p.startDate,
    p.status,
    p.createdAt,
    p.updatedAt,
  ];
  const permStr = serializePermissions(p.permissions);
  if (permStr) {
    base.push(escapeSpreadsheetCell(permStr));
  }
  return base;
}

function deserializeIntern(row: readonly string[], rowNumber: number): InternProfile {
  const tab = SHEET_TABS.INTERNS;
  const roleParsed = UserRoleSchema.safeParse((row[7] ?? "").trim());
  const statusParsed = AccountStatusSchema.safeParse((row[13] ?? "").trim());
  if (!roleParsed.success || !statusParsed.success) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.MALFORMED_RECORD,
      message: `Invalid role or account status in "${tab}" at row ${rowNumber}.`,
      statusCode: 500,
    });
  }

  const startDate = requireNonEmpty(row[12], "start_date", tab, rowNumber);
  if (!isValidIsoDate(startDate)) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.MALFORMED_RECORD,
      message: `Invalid start_date "${startDate}" in "${tab}" at row ${rowNumber}.`,
      statusCode: 500,
    });
  }

  const email = unescapeSpreadsheetCell(row[3]).trim();
  const supervisorId = unescapeSpreadsheetCell(row[9]).trim();
  const permissions = deserializePermissions(row[16]);

  return {
    internId: requireNonEmpty(row[0], "intern_id", tab, rowNumber),
    discordUserId: requireNonEmpty(row[1], "discord_user_id", tab, rowNumber),
    fullName: requireNonEmpty(row[2], "full_name", tab, rowNumber),
    email: email || undefined,
    school: requireNonEmpty(row[4], "school", tab, rowNumber),
    course: requireNonEmpty(row[5], "course", tab, rowNumber),
    team: requireNonEmpty(row[6], "team", tab, rowNumber),
    role: roleParsed.data,
    canEditAttendance: deserializeBoolean(row[8]),
    ...(permissions ? { permissions } : {}),
    supervisorId: supervisorId || undefined,
    supervisorName: unescapeSpreadsheetCell(row[10]).trim(),
    requiredMinutes: requireValidInt(row[11], "required_minutes", tab, rowNumber),
    startDate,
    status: statusParsed.data,
    createdAt: requireNonEmpty(row[14], "created_at", tab, rowNumber),
    updatedAt: requireNonEmpty(row[15], "updated_at", tab, rowNumber),
  };
}

export class SheetsUserRepository implements UserRepository {
  constructor(private readonly transport: SheetsTransport) {}

  private async readAllIndexed(): Promise<IndexedRecord<InternProfile>[]> {
    const rows = await this.transport.getValues(`'${SHEET_TABS.INTERNS}'!A:Q`);
    validateSheetHeaders(SHEET_TABS.INTERNS, rows[0]);
    const seenIds = new Set<string>();
    const results: IndexedRecord<InternProfile>[] = [];
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      if (!row || isCompletelyEmptyRow(row)) continue;
      const rowNumber = i + 1;
      const record = deserializeIntern(row, rowNumber);
      if (seenIds.has(record.internId)) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.DUPLICATE_IDENTIFIER,
          message: `Duplicate identifier "${record.internId}" detected in "${SHEET_TABS.INTERNS}" at row ${rowNumber}.`,
          statusCode: 500,
        });
      }
      seenIds.add(record.internId);
      results.push({ rowNumber, record });
    }
    return results;
  }

  public async findByInternId(internId: string): Promise<InternProfile | null> {
    const items = await this.readAllIndexed();
    return items.find((i) => i.record.internId === internId)?.record ?? null;
  }

  public async findByDiscordUserId(discordUserId: string): Promise<InternProfile | null> {
    const items = await this.readAllIndexed();
    return items.find((i) => i.record.discordUserId === discordUserId)?.record ?? null;
  }

  public async listAll(): Promise<InternProfile[]> {
    return (await this.readAllIndexed()).map((i) => i.record);
  }

  public async listBySupervisorId(supervisorId: string): Promise<InternProfile[]> {
    return (await this.readAllIndexed())
      .map((i) => i.record)
      .filter((p) => p.supervisorId === supervisorId);
  }

  public async upsertUser(profile: InternProfile): Promise<InternProfile> {
    const items = await this.readAllIndexed();
    const existing = items.find((i) => i.record.internId === profile.internId);
    const serialized = serializeIntern(profile);
    const touchesPermissionsCol =
      serialized.length > 16 || Boolean(existing?.record.permissions?.length);
    const rowValues = touchesPermissionsCol
      ? [...serialized, ...(serialized.length < 17 ? [""] : [])]
      : serialized;

    if (existing) {
      const range = touchesPermissionsCol
        ? `'${SHEET_TABS.INTERNS}'!A${existing.rowNumber}:Q${existing.rowNumber}`
        : getTabRowRange(SHEET_TABS.INTERNS, existing.rowNumber);
      await this.transport.updateRow(range, rowValues);
    } else {
      const range = touchesPermissionsCol
        ? `'${SHEET_TABS.INTERNS}'!A:Q`
        : getTabFullRange(SHEET_TABS.INTERNS);
      await this.transport.appendRow(range, rowValues);
    }
    return profile;
  }
}

// =============================================================================
// 2. Attendance Sessions, Daily Summary & Internship Progress Repository
// =============================================================================

function serializeSession(s: AttendanceSession): string[] {
  return [
    escapeSpreadsheetCell(s.sessionId),
    escapeSpreadsheetCell(s.internId),
    s.attendanceDate,
    s.startTimestamp,
    s.endTimestamp ?? "",
    serializeNullableInt(s.durationMinutes),
    s.source,
    s.status,
    escapeSpreadsheetCell(s.remarks),
    escapeSpreadsheetCell(s.idempotencyKey),
    escapeSpreadsheetCell(s.payloadHash ?? ""),
    escapeSpreadsheetCell(s.timeOutIdempotencyKey ?? ""),
    escapeSpreadsheetCell(s.timeOutPayloadHash ?? ""),
    s.originalStartTimestamp,
    s.originalEndTimestamp ?? "",
    s.createdAt,
    s.updatedAt,
  ];
}

function deserializeSession(row: readonly string[], rowNumber: number): AttendanceSession {
  const tab = SHEET_TABS.ATTENDANCE_SESSIONS;
  const sourceParsed = SessionSourceSchema.safeParse((row[6] ?? "").trim());
  const statusParsed = SessionStatusSchema.safeParse((row[7] ?? "").trim());
  if (!sourceParsed.success || !statusParsed.success) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.MALFORMED_RECORD,
      message: `Invalid source or status in "${tab}" at row ${rowNumber}.`,
      statusCode: 500,
    });
  }

  const attendanceDate = requireNonEmpty(row[2], "attendance_date", tab, rowNumber);
  const startTimestamp = requireNonEmpty(row[3], "start_timestamp", tab, rowNumber);
  const endTimestampRaw = (row[4] ?? "").trim();
  const endTimestamp = endTimestampRaw === "" ? null : endTimestampRaw;

  if (!isValidIsoDate(attendanceDate) || !parseStrictTimestamp(startTimestamp)) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.MALFORMED_RECORD,
      message: `Invalid attendance_date or start_timestamp in "${tab}" at row ${rowNumber}.`,
      statusCode: 500,
    });
  }
  if (endTimestamp !== null && !parseStrictTimestamp(endTimestamp)) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.MALFORMED_RECORD,
      message: `Invalid end_timestamp in "${tab}" at row ${rowNumber}.`,
      statusCode: 500,
    });
  }

  let durationMinutes: number | null;
  try {
    durationMinutes = deserializeNullableInt(row[5]);
  } catch {
    throw new SheetsDataError({
      code: API_ERROR_CODES.MALFORMED_RECORD,
      message: `Malformed duration_minutes in "${tab}" at row ${rowNumber}.`,
      statusCode: 500,
    });
  }

  const payloadHash = unescapeSpreadsheetCell(row[10]).trim();
  const timeOutKey = unescapeSpreadsheetCell(row[11]).trim();
  const timeOutHash = unescapeSpreadsheetCell(row[12]).trim();
  const originalEndRaw = (row[14] ?? "").trim();

  return {
    sessionId: requireNonEmpty(row[0], "session_id", tab, rowNumber),
    internId: requireNonEmpty(row[1], "intern_id", tab, rowNumber),
    attendanceDate,
    startTimestamp,
    endTimestamp,
    durationMinutes,
    source: sourceParsed.data,
    status: statusParsed.data,
    remarks: unescapeSpreadsheetCell(row[8]),
    idempotencyKey: requireNonEmpty(row[9], "idempotency_key", tab, rowNumber),
    payloadHash: payloadHash || null,
    timeOutIdempotencyKey: timeOutKey || null,
    timeOutPayloadHash: timeOutHash || null,
    originalStartTimestamp: requireNonEmpty(row[13], "original_start_timestamp", tab, rowNumber),
    originalEndTimestamp: originalEndRaw === "" ? null : originalEndRaw,
    createdAt: requireNonEmpty(row[15], "created_at", tab, rowNumber),
    updatedAt: requireNonEmpty(row[16], "updated_at", tab, rowNumber),
  };
}

function serializeDailySummary(d: DailySummary): string[] {
  return [
    escapeSpreadsheetCell(d.summaryId),
    escapeSpreadsheetCell(d.internId),
    d.attendanceDate,
    d.monthKey,
    serializeNullableInt(d.completedSessionCount),
    serializeNullableInt(d.pendingSessionCount),
    serializeNullableInt(d.flaggedSessionCount),
    serializeNullableInt(d.rejectedSessionCount),
    serializeNullableInt(d.totalRenderedMinutes),
    serializeNullableInt(d.pendingRenderedMinutes),
    serializeNullableInt(d.breakDeductionMinutes),
    serializeNullableInt(d.creditedMinutes),
    serializeNullableInt(d.excessMinutes),
    serializeBoolean(d.isWeekend),
    serializeBoolean(d.isHoliday),
    escapeSpreadsheetCell(d.dailyRemarks),
    d.recalculatedAt,
  ];
}

function deserializeDailySummary(row: readonly string[], rowNumber: number): DailySummary {
  const tab = SHEET_TABS.DAILY_SUMMARY;
  return {
    summaryId: requireNonEmpty(row[0], "summary_id", tab, rowNumber),
    internId: requireNonEmpty(row[1], "intern_id", tab, rowNumber),
    attendanceDate: requireNonEmpty(row[2], "attendance_date", tab, rowNumber),
    monthKey: requireNonEmpty(row[3], "month_key", tab, rowNumber),
    completedSessionCount: requireValidInt(row[4], "completed_session_count", tab, rowNumber),
    pendingSessionCount: requireValidInt(row[5], "pending_session_count", tab, rowNumber),
    flaggedSessionCount: requireValidInt(row[6], "flagged_session_count", tab, rowNumber),
    rejectedSessionCount: requireValidInt(row[7], "rejected_session_count", tab, rowNumber),
    totalRenderedMinutes: requireValidInt(row[8], "total_rendered_minutes", tab, rowNumber),
    pendingRenderedMinutes: requireValidInt(row[9], "pending_rendered_minutes", tab, rowNumber),
    breakDeductionMinutes: requireValidInt(row[10], "break_deduction_minutes", tab, rowNumber),
    creditedMinutes: requireValidInt(row[11], "credited_minutes", tab, rowNumber),
    excessMinutes: requireValidInt(row[12], "excess_minutes", tab, rowNumber),
    isWeekend: deserializeBoolean(row[13]),
    isHoliday: deserializeBoolean(row[14]),
    dailyRemarks: unescapeSpreadsheetCell(row[15]),
    recalculatedAt: requireNonEmpty(row[16], "recalculated_at", tab, rowNumber),
  };
}

function serializeProgress(p: InternshipProgress): string[] {
  return [
    escapeSpreadsheetCell(p.internId),
    serializeNullableInt(p.requiredMinutes),
    serializeNullableInt(p.totalCreditedMinutes),
    serializeNullableInt(p.remainingMinutes),
    String(p.completionPercent),
    serializeNullableInt(p.completedDaysCount),
    serializeNullableInt(p.flaggedSessionsCount),
    p.projectedCompletionDate ?? "",
    p.lastActivityAt ?? "",
    p.recalculatedAt,
  ];
}

function deserializeProgress(row: readonly string[], rowNumber: number): InternshipProgress {
  const tab = SHEET_TABS.INTERNSHIP_PROGRESS;
  const pct = Number((row[4] ?? "").trim());
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.MALFORMED_RECORD,
      message: `Malformed completion_percent in "${tab}" at row ${rowNumber}.`,
      statusCode: 500,
    });
  }

  const proj = (row[7] ?? "").trim();
  const lastAct = (row[8] ?? "").trim();

  return {
    internId: requireNonEmpty(row[0], "intern_id", tab, rowNumber),
    requiredMinutes: requireValidInt(row[1], "required_minutes", tab, rowNumber),
    totalCreditedMinutes: requireValidInt(row[2], "total_credited_minutes", tab, rowNumber),
    remainingMinutes: requireValidInt(row[3], "remaining_minutes", tab, rowNumber),
    completionPercent: pct,
    completedDaysCount: requireValidInt(row[5], "completed_days_count", tab, rowNumber),
    flaggedSessionsCount: requireValidInt(row[6], "flagged_sessions_count", tab, rowNumber),
    projectedCompletionDate: proj || null,
    lastActivityAt: lastAct || null,
    recalculatedAt: requireNonEmpty(row[9], "recalculated_at", tab, rowNumber),
  };
}

export class SheetsAttendanceRepository implements AttendanceRepository {
  constructor(private readonly transport: SheetsTransport) {}

  private async readSessionsIndexed(): Promise<IndexedRecord<AttendanceSession>[]> {
    return readIndexedTab(
      this.transport,
      SHEET_TABS.ATTENDANCE_SESSIONS,
      deserializeSession,
      (s) => s.sessionId,
    );
  }

  private async readSummariesIndexed(): Promise<IndexedRecord<DailySummary>[]> {
    return readIndexedTab(
      this.transport,
      SHEET_TABS.DAILY_SUMMARY,
      deserializeDailySummary,
      (d) => d.summaryId,
    );
  }

  private async readProgressIndexed(): Promise<IndexedRecord<InternshipProgress>[]> {
    return readIndexedTab(
      this.transport,
      SHEET_TABS.INTERNSHIP_PROGRESS,
      deserializeProgress,
      (p) => p.internId,
    );
  }

  public async findSessionByIdempotencyKey(key: string): Promise<AttendanceSession | null> {
    const items = await this.readSessionsIndexed();
    return items.find((i) => i.record.idempotencyKey === key)?.record ?? null;
  }

  public async findSessionByTimeOutIdempotencyKey(key: string): Promise<AttendanceSession | null> {
    const items = await this.readSessionsIndexed();
    return items.find((i) => i.record.timeOutIdempotencyKey === key)?.record ?? null;
  }

  public async listSessionsByIntern(
    internId: string,
    monthKey?: string,
  ): Promise<AttendanceSession[]> {
    const items = await this.readSessionsIndexed();
    return items
      .map((i) => i.record)
      .filter((s) => s.internId === internId && (!monthKey || s.attendanceDate.startsWith(monthKey)));
  }

  public async findActiveSession(internId: string): Promise<AttendanceSession | null> {
    const sessions = await this.listSessionsByIntern(internId);
    return sessions.find((s) => s.status === "ACTIVE") ?? null;
  }

  public async appendSession(session: AttendanceSession): Promise<AttendanceSession> {
    const items = await this.readSessionsIndexed();
    if (items.some((i) => i.record.sessionId === session.sessionId)) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.DUPLICATE_IDENTIFIER,
        message: `Session "${session.sessionId}" already exists.`,
        statusCode: 409,
      });
    }
    await this.transport.appendRow(
      getTabFullRange(SHEET_TABS.ATTENDANCE_SESSIONS),
      serializeSession(session),
    );
    return session;
  }

  public async updateSession(session: AttendanceSession): Promise<AttendanceSession> {
    const items = await this.readSessionsIndexed();
    const existing = items.find((i) => i.record.sessionId === session.sessionId);
    if (!existing) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.NOT_FOUND,
        message: `Session "${session.sessionId}" not found for update.`,
        statusCode: 404,
      });
    }
    await this.transport.updateRow(
      getTabRowRange(SHEET_TABS.ATTENDANCE_SESSIONS, existing.rowNumber),
      serializeSession(session),
    );
    return session;
  }

  public async listDailySummaries(internId: string, monthKey?: string): Promise<DailySummary[]> {
    const items = await this.readSummariesIndexed();
    return items
      .map((i) => i.record)
      .filter((d) => d.internId === internId && (!monthKey || d.monthKey === monthKey))
      .sort((a, b) => a.attendanceDate.localeCompare(b.attendanceDate));
  }

  public async upsertDailySummaries(summaries: DailySummary[]): Promise<void> {
    if (summaries.length === 0) return;
    const existing = await this.readSummariesIndexed();
    const byId = new Map(existing.map((e) => [e.record.summaryId, e.rowNumber]));

    const updates: { range: string; values: string[][] }[] = [];
    const appends: string[][] = [];

    for (const summary of summaries) {
      const row = serializeDailySummary(summary);
      const rowNum = byId.get(summary.summaryId);
      if (rowNum) {
        updates.push({
          range: getTabRowRange(SHEET_TABS.DAILY_SUMMARY, rowNum),
          values: [row],
        });
      } else {
        appends.push(row);
      }
    }

    if (updates.length > 0) {
      await this.transport.batchUpdateValues(updates);
    }
    for (const row of appends) {
      await this.transport.appendRow(getTabFullRange(SHEET_TABS.DAILY_SUMMARY), row);
    }
  }

  /**
   * Idempotently replaces all Daily Summary rows for a single intern while
   * preserving every other intern's summaries intact.
   *
   * Safety against partial-crash blanking: writes the full updated table first
   * via `batchUpdateValues` starting at A1, then clears ONLY any trailing surplus
   * rows beyond the new row count so row 1 headers and active rows are never
   * transiently blanked out. Must be invoked inside `withNamedLock("tab:daily_summary")`.
   */
  public async replaceDailySummariesForIntern(
    internId: string,
    summaries: DailySummary[],
  ): Promise<void> {
    const tab = SHEET_TABS.DAILY_SUMMARY;
    const rawRows = await this.transport.getValues(getTabFullRange(tab));
    validateSheetHeaders(tab, rawRows[0]);
    const previousRowCount = rawRows.length;

    const preserved: DailySummary[] = [];
    for (let i = 1; i < rawRows.length; i++) {
      const row = rawRows[i];
      if (!row || isCompletelyEmptyRow(row)) continue;
      const parsed = deserializeDailySummary(row, i + 1);
      if (parsed.internId !== internId) {
        preserved.push(parsed);
      }
    }

    const combined = [...preserved, ...summaries].sort((a, b) =>
      a.summaryId.localeCompare(b.summaryId),
    );

    const headerRow = [...SHEET_SCHEMAS[tab]];
    const allRows = [headerRow, ...combined.map(serializeDailySummary)];

    await this.transport.batchUpdateValues([
      {
        range: `'${tab}'!A1`,
        values: allRows,
      },
    ]);

    if (previousRowCount > allRows.length) {
      const lastCol = getTabRowRange(tab, 1).split(":")[1]?.replace(/\d+$/, "") ?? "Q";
      await this.transport.clearRange(
        `'${tab}'!A${allRows.length + 1}:${lastCol}${previousRowCount}`,
      );
    }
  }

  public async getProgress(internId: string): Promise<InternshipProgress | null> {
    const items = await this.readProgressIndexed();
    return items.find((i) => i.record.internId === internId)?.record ?? null;
  }

  public async upsertProgress(progress: InternshipProgress): Promise<void> {
    const items = await this.readProgressIndexed();
    const existing = items.find((i) => i.record.internId === progress.internId);
    const serialized = serializeProgress(progress);
    if (existing) {
      await this.transport.updateRow(
        getTabRowRange(SHEET_TABS.INTERNSHIP_PROGRESS, existing.rowNumber),
        serialized,
      );
    } else {
      await this.transport.appendRow(getTabFullRange(SHEET_TABS.INTERNSHIP_PROGRESS), serialized);
    }
  }
}

// =============================================================================
// 3. Correction Requests Repository (Tab: Correction Requests)
// =============================================================================

function serializeCorrection(c: CorrectionRequest): string[] {
  return [
    escapeSpreadsheetCell(c.requestId),
    escapeSpreadsheetCell(c.internId),
    escapeSpreadsheetCell(c.targetSessionId ?? ""),
    c.attendanceDate,
    c.requestType,
    c.proposedStartTimestamp ?? "",
    c.proposedEndTimestamp ?? "",
    escapeSpreadsheetCell(c.reason),
    c.status,
    escapeSpreadsheetCell(c.reviewedBy ?? ""),
    escapeSpreadsheetCell(c.reviewNotes ?? ""),
    escapeSpreadsheetCell(c.idempotencyKey ?? ""),
    escapeSpreadsheetCell(c.payloadHash ?? ""),
    escapeSpreadsheetCell(c.reviewIdempotencyKey ?? ""),
    escapeSpreadsheetCell(c.reviewPayloadHash ?? ""),
    c.createdAt,
    c.reviewedAt ?? "",
  ];
}

function deserializeCorrection(row: readonly string[], rowNumber: number): CorrectionRequest {
  const tab = SHEET_TABS.CORRECTION_REQUESTS;
  const typeParsed = CorrectionRequestTypeSchema.safeParse((row[4] ?? "").trim());
  const statusRaw = (row[8] ?? "").trim() as CorrectionRequestStatus;
  if (!typeParsed.success || !["PENDING", "APPROVED", "REJECTED"].includes(statusRaw)) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.MALFORMED_RECORD,
      message: `Invalid request_type or status in "${tab}" at row ${rowNumber}.`,
      statusCode: 500,
    });
  }

  return {
    requestId: requireNonEmpty(row[0], "request_id", tab, rowNumber),
    internId: requireNonEmpty(row[1], "intern_id", tab, rowNumber),
    targetSessionId: unescapeSpreadsheetCell(row[2]).trim() || null,
    attendanceDate: requireNonEmpty(row[3], "attendance_date", tab, rowNumber),
    requestType: typeParsed.data,
    proposedStartTimestamp: (row[5] ?? "").trim() || null,
    proposedEndTimestamp: (row[6] ?? "").trim() || null,
    reason: unescapeSpreadsheetCell(row[7]),
    status: statusRaw,
    reviewedBy: unescapeSpreadsheetCell(row[9]).trim() || null,
    reviewNotes: unescapeSpreadsheetCell(row[10]) || null,
    idempotencyKey: unescapeSpreadsheetCell(row[11]).trim() || null,
    payloadHash: unescapeSpreadsheetCell(row[12]).trim() || null,
    reviewIdempotencyKey: unescapeSpreadsheetCell(row[13]).trim() || null,
    reviewPayloadHash: unescapeSpreadsheetCell(row[14]).trim() || null,
    createdAt: requireNonEmpty(row[15], "created_at", tab, rowNumber),
    reviewedAt: (row[16] ?? "").trim() || null,
  };
}

export class SheetsCorrectionRepository implements CorrectionRepository {
  constructor(private readonly transport: SheetsTransport) {}

  private async readAllIndexed(): Promise<IndexedRecord<CorrectionRequest>[]> {
    return readIndexedTab(
      this.transport,
      SHEET_TABS.CORRECTION_REQUESTS,
      deserializeCorrection,
      (c) => c.requestId,
    );
  }

  public async listByIntern(internId: string): Promise<CorrectionRequest[]> {
    return (await this.readAllIndexed())
      .map((i) => i.record)
      .filter((c) => c.internId === internId);
  }

  public async listByInternIds(internIds: string[]): Promise<CorrectionRequest[]> {
    const allowed = new Set(internIds);
    return (await this.readAllIndexed())
      .map((i) => i.record)
      .filter((c) => allowed.has(c.internId));
  }

  public async findById(requestId: string): Promise<CorrectionRequest | null> {
    return (await this.readAllIndexed()).find((i) => i.record.requestId === requestId)?.record ?? null;
  }

  public async findByIdempotencyKey(key: string): Promise<CorrectionRequest | null> {
    return (
      (await this.readAllIndexed()).find((i) => i.record.idempotencyKey === key)?.record ?? null
    );
  }

  public async findByReviewIdempotencyKey(key: string): Promise<CorrectionRequest | null> {
    return (
      (await this.readAllIndexed()).find((i) => i.record.reviewIdempotencyKey === key)?.record ??
      null
    );
  }

  public async create(request: CorrectionRequest): Promise<CorrectionRequest> {
    const existing = await this.readAllIndexed();
    if (existing.some((i) => i.record.requestId === request.requestId)) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.DUPLICATE_IDENTIFIER,
        message: `Correction request "${request.requestId}" already exists.`,
        statusCode: 409,
      });
    }
    await this.transport.appendRow(
      getTabFullRange(SHEET_TABS.CORRECTION_REQUESTS),
      serializeCorrection(request),
    );
    return request;
  }

  public async update(request: CorrectionRequest): Promise<CorrectionRequest> {
    const existing = await this.readAllIndexed();
    const match = existing.find((i) => i.record.requestId === request.requestId);
    if (!match) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.NOT_FOUND,
        message: `Correction request "${request.requestId}" not found.`,
        statusCode: 404,
      });
    }
    await this.transport.updateRow(
      getTabRowRange(SHEET_TABS.CORRECTION_REQUESTS, match.rowNumber),
      serializeCorrection(request),
    );
    return request;
  }
}

// =============================================================================
// 4. Append-Only Audit Log Repository (Tab: Adjustment Logs)
// =============================================================================

const VALID_AUDIT_ACTIONS: ReadonlySet<string> = new Set<AuditActionType>([
  "EDIT_SESSION",
  "ADD_SESSION",
  "RESOLVE_FLAGGED",
  "APPROVE_NON_WORKING_DAY",
  "REJECT_NON_WORKING_DAY",
  "VOID_SESSION",
]);

function serializeAuditLog(l: AdjustmentLog): string[] {
  return [
    escapeSpreadsheetCell(l.logId),
    escapeSpreadsheetCell(l.sessionId),
    escapeSpreadsheetCell(l.internId),
    escapeSpreadsheetCell(l.relatedRequestId ?? ""),
    l.actionType,
    escapeSpreadsheetCell(l.beforeJson),
    escapeSpreadsheetCell(l.afterJson),
    escapeSpreadsheetCell(l.reason),
    escapeSpreadsheetCell(l.actorUserId),
    escapeSpreadsheetCell(l.actorName),
    l.actorRole,
    escapeSpreadsheetCell(l.idempotencyKey ?? ""),
    escapeSpreadsheetCell(l.payloadHash ?? ""),
    l.createdAt,
  ];
}

function deserializeAuditLog(row: readonly string[], rowNumber: number): AdjustmentLog {
  const tab = SHEET_TABS.ADJUSTMENT_LOGS;
  const actionType = (row[4] ?? "").trim();
  const roleParsed = UserRoleSchema.safeParse((row[10] ?? "").trim());
  if (!VALID_AUDIT_ACTIONS.has(actionType) || !roleParsed.success) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.MALFORMED_RECORD,
      message: `Invalid action_type or actor_role in "${tab}" at row ${rowNumber}.`,
      statusCode: 500,
    });
  }

  return {
    logId: requireNonEmpty(row[0], "log_id", tab, rowNumber),
    sessionId: requireNonEmpty(row[1], "session_id", tab, rowNumber),
    internId: requireNonEmpty(row[2], "intern_id", tab, rowNumber),
    relatedRequestId: unescapeSpreadsheetCell(row[3]).trim() || null,
    actionType: actionType as AuditActionType,
    beforeJson: unescapeSpreadsheetCell(row[5]),
    afterJson: unescapeSpreadsheetCell(row[6]),
    reason: unescapeSpreadsheetCell(row[7]),
    actorUserId: requireNonEmpty(row[8], "actor_user_id", tab, rowNumber),
    actorName: requireNonEmpty(row[9], "actor_name", tab, rowNumber),
    actorRole: roleParsed.data,
    idempotencyKey: unescapeSpreadsheetCell(row[11]).trim() || null,
    payloadHash: unescapeSpreadsheetCell(row[12]).trim() || null,
    createdAt: requireNonEmpty(row[13], "created_at", tab, rowNumber),
  };
}

/**
 * Append-Only Audit Log Repository.
 * Intentionally exposes NO update or delete methods at the application layer.
 */
export class SheetsAuditLogRepository implements AuditLogRepository {
  constructor(private readonly transport: SheetsTransport) {}

  private async readAllIndexed(): Promise<IndexedRecord<AdjustmentLog>[]> {
    return readIndexedTab(
      this.transport,
      SHEET_TABS.ADJUSTMENT_LOGS,
      deserializeAuditLog,
      (l) => l.logId,
    );
  }

  public async append(log: AdjustmentLog): Promise<AdjustmentLog> {
    const existing = await this.readAllIndexed();
    if (existing.some((i) => i.record.logId === log.logId)) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.DUPLICATE_IDENTIFIER,
        message: `Audit log "${log.logId}" already exists.`,
        statusCode: 409,
      });
    }
    await this.transport.appendRow(
      getTabFullRange(SHEET_TABS.ADJUSTMENT_LOGS),
      serializeAuditLog(log),
    );
    return log;
  }

  public async findByIdempotencyKey(key: string): Promise<AdjustmentLog | null> {
    return (
      (await this.readAllIndexed()).find((i) => i.record.idempotencyKey === key)?.record ?? null
    );
  }

  public async listByIntern(internId: string): Promise<AdjustmentLog[]> {
    return (await this.readAllIndexed())
      .map((i) => i.record)
      .filter((l) => l.internId === internId);
  }

  public async listByInternIds(internIds: string[]): Promise<AdjustmentLog[]> {
    const allowed = new Set(internIds);
    return (await this.readAllIndexed())
      .map((i) => i.record)
      .filter((l) => allowed.has(l.internId));
  }
}

// =============================================================================
// 5. Holidays Repository (Tab: Holidays)
// =============================================================================

function serializeHoliday(h: HolidayEntry): string[] {
  return [
    h.holidayDate,
    escapeSpreadsheetCell(h.name),
    h.type,
    escapeSpreadsheetCell(h.notes ?? ""),
    escapeSpreadsheetCell(h.updatedBy ?? ""),
    h.updatedAt ?? "",
  ];
}

function deserializeHoliday(row: readonly string[], rowNumber: number): HolidayEntry {
  const tab = SHEET_TABS.HOLIDAYS;
  const holidayDate = requireNonEmpty(row[0], "holiday_date", tab, rowNumber);
  const type = (row[2] ?? "").trim();
  if (!isValidIsoDate(holidayDate) || (type !== "OFF" && type !== "WORKING")) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.MALFORMED_RECORD,
      message: `Invalid holiday_date or type in "${tab}" at row ${rowNumber}.`,
      statusCode: 500,
    });
  }
  return {
    holidayDate,
    name: requireNonEmpty(row[1], "name", tab, rowNumber),
    type,
    notes: unescapeSpreadsheetCell(row[3]) || undefined,
    updatedBy: unescapeSpreadsheetCell(row[4]).trim() || undefined,
    updatedAt: (row[5] ?? "").trim() || undefined,
  };
}

export class SheetsHolidayRepository implements HolidayRepository {
  constructor(private readonly transport: SheetsTransport) {}

  public async listAll(): Promise<HolidayEntry[]> {
    const items = await readIndexedTab(
      this.transport,
      SHEET_TABS.HOLIDAYS,
      deserializeHoliday,
      (h) => h.holidayDate,
    );
    return items
      .map((i) => i.record)
      .sort((a, b) => a.holidayDate.localeCompare(b.holidayDate));
  }

  public async saveAll(holidays: HolidayEntry[]): Promise<void> {
    const tab = SHEET_TABS.HOLIDAYS;
    // Validate existing headers before overwriting
    const existing = await this.transport.getValues(getTabFullRange(tab));
    validateSheetHeaders(tab, existing[0]);

    const sorted = [...holidays].sort((a, b) => a.holidayDate.localeCompare(b.holidayDate));
    const allRows = [[...SHEET_SCHEMAS[tab]], ...sorted.map(serializeHoliday)];

    // Write replacement rows FIRST so headers and calendar data are never wiped if write fails (DEF-8D4-02)
    await this.transport.batchUpdateValues([{ range: `'${tab}'!A1`, values: allRows }]);

    // Clear only trailing stale rows when the new list is shorter than the previous dataset
    if (existing.length > allRows.length) {
      const startClearRow = allRows.length + 1;
      await this.transport.clearRange(`'${tab}'!A${startClearRow}:Z${existing.length}`);
    }
  }
}
