import crypto from "node:crypto";
import {
  API_ERROR_CODES,
  ATTENDANCE_POLICY_VERSIONS,
  CURRENT_SHIFT_POLICY_VERSION,
  SHEET_TABS,
  canReviewRegistrationRequest,
  getManilaDateKey,
  isBreakOutEventType,
  isNonWorkingHoliday,
  isWeekendDate,
  reconstructShiftSnapshot,
  resolveBreakTypeFromEvent,
  roundAttendanceTimestampManila,
  validateBreakEligibility,
  validateShiftTransition,
  type AttendancePolicyVersion,
  type BreakType,
  type HolidayEntry,
  type InternProfile,
  type RegistrationNotificationState,
  type RegistrationRequest,
  type RegistrationRequestStatus,
  type SessionSource,
  type ShiftEvent,
  type ShiftEventType,
  type ShiftPolicyConfig,
  type ShiftSnapshot,
  type ShiftState,
  type WriteLockManager,
} from "@hiraiya/core";
import { SheetsDataError } from "./errors";
import { escapeSpreadsheetCell, unescapeSpreadsheetCell } from "./sanitize";
import { columnIndexToA1, getTabFullRange, getTabRowRange, SHEET_SCHEMAS, validateSheetHeaders } from "./schema";
import type { SheetsTransport } from "./client";
import type { SheetsAdminAuditRepository } from "./admin-audit";
import type { SheetsHolidayRepository, SheetsUserRepository } from "./repositories";
import { executeAdminUserMutation, type AdminMutationServices } from "./admin-mutations";

// =============================================================================
// 1. Shift Events Repository (Tab 9: Shift Events — A:K base + L:N v2.1 additive)
// =============================================================================

const SHIFT_EVENTS_EXTENDED_RANGE = `'${SHEET_TABS.SHIFT_EVENTS}'!A:N`;

function serializeShiftEvent(ev: ShiftEvent): string[] {
  const base = [
    escapeSpreadsheetCell(ev.eventId),
    escapeSpreadsheetCell(ev.shiftId),
    escapeSpreadsheetCell(ev.internId),
    ev.attributionDate,
    ev.eventType,
    ev.eventTimestamp,
    ev.resultingState,
    ev.source,
    escapeSpreadsheetCell(ev.idempotencyKey),
    escapeSpreadsheetCell(ev.notes),
    ev.createdAt,
  ];
  if (ev.officialTimestamp || ev.breakType || ev.policyVersion) {
    return [
      ...base,
      ev.officialTimestamp ?? "",
      ev.breakType ?? "",
      ev.policyVersion ?? "",
    ];
  }
  return base;
}

function deserializeShiftEvent(row: readonly string[]): ShiftEvent {
  const rawOfficial = (row[11] ?? "").trim();
  const rawBreak = (row[12] ?? "").trim();
  const rawPolicy = (row[13] ?? "").trim();
  const breakType: BreakType | null =
    rawBreak === "LB" || rawBreak === "B1" || rawBreak === "B2" ? rawBreak : null;
  const policyVersion: AttendancePolicyVersion | undefined =
    rawPolicy === ATTENDANCE_POLICY_VERSIONS.TOKIMORI_FLEXIBLE_V2 ||
    rawPolicy === ATTENDANCE_POLICY_VERSIONS.FLEXIBLE_SHIFT_V1 ||
    rawPolicy === ATTENDANCE_POLICY_VERSIONS.LEGACY_FIXED_BREAK_V1
      ? rawPolicy
      : undefined;

  return {
    eventId: unescapeSpreadsheetCell(row[0]).trim(),
    shiftId: unescapeSpreadsheetCell(row[1]).trim(),
    internId: unescapeSpreadsheetCell(row[2]).trim(),
    attributionDate: (row[3] ?? "").trim(),
    eventType: (row[4] ?? "").trim() as ShiftEventType,
    eventTimestamp: (row[5] ?? "").trim(),
    ...(rawOfficial ? { officialTimestamp: rawOfficial } : {}),
    ...(breakType ? { breakType } : {}),
    ...(policyVersion ? { policyVersion } : {}),
    resultingState: (row[6] ?? "").trim() as ShiftState,
    source: ((row[7] ?? "").trim() || "DISCORD") as SessionSource,
    idempotencyKey: unescapeSpreadsheetCell(row[8]).trim(),
    notes: unescapeSpreadsheetCell(row[9]),
    createdAt: (row[10] ?? "").trim(),
  };
}

export class SheetsShiftEventRepository {
  constructor(private readonly transport: SheetsTransport) {}

  public async listAll(): Promise<ShiftEvent[]> {
    const rows = await this.transport.getValues(SHIFT_EVENTS_EXTENDED_RANGE);
    validateSheetHeaders(SHEET_TABS.SHIFT_EVENTS, rows[0]);
    const out: ShiftEvent[] = [];
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.every((c) => !c || c.trim() === "")) continue;
      out.push(deserializeShiftEvent(r));
    }
    return out;
  }

  public async listByIntern(internId: string): Promise<ShiftEvent[]> {
    const all = await this.listAll();
    return all.filter((e) => e.internId === internId);
  }

  public async findByIdempotencyKey(idempotencyKey: string): Promise<ShiftEvent | null> {
    const all = await this.listAll();
    return all.find((e) => e.idempotencyKey === idempotencyKey) ?? null;
  }

  public async appendEvent(ev: ShiftEvent): Promise<ShiftEvent> {
    const rows = await this.transport.getValues(SHIFT_EVENTS_EXTENDED_RANGE);
    validateSheetHeaders(SHEET_TABS.SHIFT_EVENTS, rows[0]);
    const serialized = serializeShiftEvent(ev);
    const range = serialized.length > 11 ? SHIFT_EVENTS_EXTENDED_RANGE : getTabFullRange(SHEET_TABS.SHIFT_EVENTS);
    await this.transport.appendRow(range, serialized);
    return ev;
  }
}

// =============================================================================
// 2. Flexible Shift Attendance Service
// =============================================================================

export class ShiftAttendanceService {
  constructor(
    private readonly deps: {
      readonly shiftEvents: SheetsShiftEventRepository;
      readonly users: Pick<SheetsUserRepository, "findByInternId">;
      readonly holidays: Pick<SheetsHolidayRepository, "listAll">;
      readonly locks: WriteLockManager;
      readonly policy?: ShiftPolicyConfig;
    },
  ) {}

  private groupShifts(events: readonly ShiftEvent[]): Map<string, ShiftEvent[]> {
    const byShift = new Map<string, ShiftEvent[]>();
    for (const ev of events) {
      const list = byShift.get(ev.shiftId) ?? [];
      list.push(ev);
      byShift.set(ev.shiftId, list);
    }
    return byShift;
  }

  public async getOpenShiftSnapshot(internId: string, nowIso: string): Promise<ShiftSnapshot | null> {
    const events = await this.deps.shiftEvents.listByIntern(internId);
    const byShift = this.groupShifts(events);
    for (const shiftEvs of byShift.values()) {
      const snap = reconstructShiftSnapshot(shiftEvs, nowIso, { policy: this.deps.policy });
      if (snap && snap.state !== "CLOSED" && snap.state !== "OFF_DUTY") {
        return snap;
      }
    }
    return null;
  }

  public async listShiftSnapshots(internId: string, nowIso: string): Promise<ShiftSnapshot[]> {
    const events = await this.deps.shiftEvents.listByIntern(internId);
    const byShift = this.groupShifts(events);
    const snapshots: ShiftSnapshot[] = [];
    for (const shiftEvs of byShift.values()) {
      const snap = reconstructShiftSnapshot(shiftEvs, nowIso, { policy: this.deps.policy });
      if (snap) snapshots.push(snap);
    }
    return snapshots.sort((a, b) => a.timeInTimestamp.localeCompare(b.timeInTimestamp));
  }

  /**
   * Records a validated, idempotent shift event (`TIME_IN`, `BREAK_OUT`, `BREAK_IN`,
   * `SESSION_PAUSE`, `SESSION_RESUME`, `TIME_OUT`) under the intern's write lock.
   *
   * Guarantees:
   * - Single open shift per intern.
   * - Strict state machine transitions (cannot break + pause simultaneously).
   * - Non-working-day check applies ONLY when starting a NEW shift (`TIME_IN`);
   *   continuing an already-authorized shift across midnight never creates a
   *   duplicate shift or resets/deducts work credit.
   * - Preserves authoritative accepted timestamp (`nowTimestamp`) across queue delays.
   */
  public async recordShiftEvent(input: {
    internId: string;
    eventType: ShiftEventType;
    nowTimestamp: string;
    idempotencyKey: string;
    source?: SessionSource;
    notes?: string;
  }): Promise<{
    event: ShiftEvent;
    snapshot: ShiftSnapshot;
    idempotentReplay: boolean;
  }> {
    return this.deps.locks.withInternLock(input.internId, async () => {
      const intern = await this.deps.users.findByInternId(input.internId);
      if (!intern || intern.status !== "ACTIVE" || intern.role !== "INTERN") {
        throw new SheetsDataError({
          code: API_ERROR_CODES.FORBIDDEN,
          message: "Intern account is inactive or not authorized for attendance.",
          statusCode: 403,
        });
      }

      // Idempotent replay check
      const existingEvent = await this.deps.shiftEvents.findByIdempotencyKey(input.idempotencyKey);
      if (existingEvent) {
        if (
          existingEvent.internId !== input.internId ||
          existingEvent.eventType !== input.eventType
        ) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.IDEMPOTENCY_CONFLICT,
            message: "This idempotency key was already used for a different shift event.",
            statusCode: 409,
          });
        }
        const allForIntern = await this.deps.shiftEvents.listByIntern(input.internId);
        const shiftEvs = allForIntern.filter((e) => e.shiftId === existingEvent.shiftId);
        const snap = reconstructShiftSnapshot(shiftEvs, input.nowTimestamp, {
          policy: this.deps.policy,
        })!;
        return { event: existingEvent, snapshot: snap, idempotentReplay: true };
      }

      const allEvents = await this.deps.shiftEvents.listByIntern(input.internId);
      const byShift = this.groupShifts(allEvents);

      let openShiftEvents: ShiftEvent[] | null = null;
      let openSnap: ShiftSnapshot | null = null;
      for (const shiftEvs of byShift.values()) {
        const snap = reconstructShiftSnapshot(shiftEvs, input.nowTimestamp, {
          policy: this.deps.policy,
        });
        if (snap && snap.state !== "CLOSED" && snap.state !== "OFF_DUTY") {
          openShiftEvents = shiftEvs;
          openSnap = snap;
          break;
        }
      }

      const currentState: ShiftState = openSnap ? openSnap.state : "OFF_DUTY";
      const transition = validateShiftTransition(currentState, input.eventType);
      if (!transition.valid) {
        throw new SheetsDataError({
          code:
            input.eventType === "TIME_IN"
              ? API_ERROR_CODES.SHIFT_ALREADY_OPEN
              : currentState === "OFF_DUTY"
                ? API_ERROR_CODES.NO_OPEN_SHIFT
                : API_ERROR_CODES.INVALID_SHIFT_TRANSITION,
          message: transition.reason,
          statusCode: 409,
        });
      }

      // Reject out-of-order timestamps earlier than the shift's previous event
      if (openSnap) {
        const prevMs = Date.parse(openSnap.lastEventTimestamp);
        const nextMs = Date.parse(input.nowTimestamp);
        if (Number.isFinite(prevMs) && Number.isFinite(nextMs) && nextMs < prevMs) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.VALIDATION_ERROR,
            message: "Shift event timestamp cannot precede the previous event on this shift.",
            statusCode: 400,
          });
        }
      }

      const policyVersion: AttendancePolicyVersion =
        openSnap?.policyVersion ??
        this.deps.policy?.policyVersion ??
        CURRENT_SHIFT_POLICY_VERSION;
      const isV2 = policyVersion === ATTENDANCE_POLICY_VERSIONS.TOKIMORI_FLEXIBLE_V2;
      const resolvedBreakType = resolveBreakTypeFromEvent(input.eventType);

      // Enforce TP-02 / TP-03 / TP-04 / TP-06 break eligibility server-side on v2 shifts
      if (isV2 && isBreakOutEventType(input.eventType)) {
        if (!openSnap) {
          throw new SheetsDataError({
            code: API_ERROR_CODES.NO_OPEN_SHIFT,
            message: "No active shift found to start a break.",
            statusCode: 409,
          });
        }
        const effectiveBreakType: BreakType = resolvedBreakType ?? "B1";
        const eligibility = validateBreakEligibility(openSnap, effectiveBreakType, this.deps.policy);
        if (!eligibility.allowed) {
          throw new SheetsDataError({
            code: API_ERROR_CODES[eligibility.code],
            message: eligibility.reason,
            statusCode: 409,
            details: {
              breakType: effectiveBreakType,
              activeWorkSeconds: openSnap.activeWorkSeconds,
              breaks: openSnap.breaks,
            },
          });
        }
      }

      // Compute official rounded timestamp for TIME_IN / TIME_OUT only (never breaks/pauses)
      let officialTimestamp: string | null = null;
      let attributionDate: string;

      if (input.eventType === "TIME_IN") {
        if (isV2) {
          const roundedIn = roundAttendanceTimestampManila(input.nowTimestamp);
          officialTimestamp = roundedIn.officialTimestamp;
          attributionDate = roundedIn.officialDateKey;

          // Prevent overlapping official shift intervals against previously closed v2 shifts
          for (const prevEvs of byShift.values()) {
            const prevSnap = reconstructShiftSnapshot(prevEvs, input.nowTimestamp, {
              policy: this.deps.policy,
            });
            if (!prevSnap || prevSnap.state !== "CLOSED" || !prevSnap.officialTimeOutTimestamp) {
              continue;
            }
            const prevStartMs = Date.parse(prevSnap.officialTimeInTimestamp);
            const prevEndMs = Date.parse(prevSnap.officialTimeOutTimestamp);
            if (
              Number.isFinite(prevStartMs) &&
              Number.isFinite(prevEndMs) &&
              roundedIn.officialEpochMs >= prevStartMs &&
              roundedIn.officialEpochMs < prevEndMs
            ) {
              throw new SheetsDataError({
                code: API_ERROR_CODES.INVALID_ROUNDED_INTERVAL,
                message:
                  "Official rounded Time In overlaps a previously closed shift interval. Submit a correction request if an authorized adjustment is required.",
                statusCode: 409,
                details: { conflictingShiftId: prevSnap.shiftId, officialTimeIn: officialTimestamp },
              });
            }
          }
        } else {
          attributionDate = getManilaDateKey(input.nowTimestamp);
        }
      } else if (input.eventType === "TIME_OUT") {
        attributionDate = openSnap!.attributionDate;
        if (isV2) {
          const roundedOut = roundAttendanceTimestampManila(input.nowTimestamp);
          officialTimestamp = roundedOut.officialTimestamp;
          const officialInMs = Date.parse(openSnap!.officialTimeInTimestamp);
          if (Number.isFinite(officialInMs) && roundedOut.officialEpochMs < officialInMs) {
            throw new SheetsDataError({
              code: API_ERROR_CODES.INVALID_ROUNDED_INTERVAL,
              message:
                "Official rounded Time Out precedes the shift's official rounded Time In. Wait until after your official shift start or submit a correction request.",
              statusCode: 409,
              details: {
                officialTimeIn: openSnap!.officialTimeInTimestamp,
                officialTimeOut: officialTimestamp,
              },
            });
          }
        }
      } else {
        attributionDate = openSnap!.attributionDate;
      }

      const holidays: HolidayEntry[] = await this.deps.holidays.listAll();
      const isNonWorking =
        isWeekendDate(attributionDate) || isNonWorkingHoliday(attributionDate, holidays);

      const shiftId = openSnap ? openSnap.shiftId : `SHF-${crypto.randomUUID()}`;
      const event: ShiftEvent = {
        eventId: `SEV-${crypto.randomUUID()}`,
        shiftId,
        internId: input.internId,
        attributionDate,
        eventType: input.eventType,
        eventTimestamp: input.nowTimestamp,
        ...(officialTimestamp ? { officialTimestamp } : {}),
        ...(resolvedBreakType ? { breakType: resolvedBreakType } : {}),
        policyVersion,
        resultingState: transition.nextState,
        source: input.source ?? "DISCORD",
        idempotencyKey: input.idempotencyKey,
        notes: input.notes?.trim() ?? "",
        createdAt: input.nowTimestamp,
      };

      await this.deps.shiftEvents.appendEvent(event);

      const updatedEvents = [...(openShiftEvents ?? []), event];
      const snapshot = reconstructShiftSnapshot(updatedEvents, input.nowTimestamp, {
        policy: this.deps.policy,
        requiresSupervisorApproval: isNonWorking,
      })!;

      return { event, snapshot, idempotentReplay: false };
    });
  }
}

// =============================================================================
// 3. Registration Requests Repository & Onboarding Service (Tab 10)
// =============================================================================

function serializeRegistrationRequest(r: RegistrationRequest): string[] {
  return [
    escapeSpreadsheetCell(r.requestId),
    escapeSpreadsheetCell(r.discordUserId),
    escapeSpreadsheetCell(r.discordUsername),
    escapeSpreadsheetCell(r.guildNickname),
    escapeSpreadsheetCell(r.guildId),
    escapeSpreadsheetCell(r.matchedRoleIds.join(",")),
    r.status,
    r.notificationState,
    escapeSpreadsheetCell(r.discordMessageId ?? ""),
    escapeSpreadsheetCell(r.discordChannelId ?? ""),
    escapeSpreadsheetCell(r.proposedFullName),
    escapeSpreadsheetCell(r.proposedTeam),
    escapeSpreadsheetCell(r.proposedSchool),
    escapeSpreadsheetCell(r.proposedCourse),
    r.proposedStartDate,
    String(r.proposedRequiredMinutes),
    escapeSpreadsheetCell(r.proposedSupervisorId),
    escapeSpreadsheetCell(r.reviewedBy ?? ""),
    r.reviewedAt ?? "",
    escapeSpreadsheetCell(r.reviewNotes ?? ""),
    r.createdAt,
    r.updatedAt,
  ];
}

function deserializeRegistrationRequest(row: readonly string[]): RegistrationRequest {
  const rolesRaw = unescapeSpreadsheetCell(row[5]).trim();
  const reqMins = Number(row[15]);
  return {
    requestId: unescapeSpreadsheetCell(row[0]).trim(),
    discordUserId: unescapeSpreadsheetCell(row[1]).trim(),
    discordUsername: unescapeSpreadsheetCell(row[2]).trim(),
    guildNickname: unescapeSpreadsheetCell(row[3]).trim(),
    guildId: unescapeSpreadsheetCell(row[4]).trim(),
    matchedRoleIds: rolesRaw ? rolesRaw.split(",").map((s) => s.trim()).filter(Boolean) : [],
    status: ((row[6] ?? "PENDING").trim() || "PENDING") as RegistrationRequestStatus,
    notificationState: ((row[7] ?? "QUEUED").trim() || "QUEUED") as RegistrationNotificationState,
    discordMessageId: unescapeSpreadsheetCell(row[8]).trim() || null,
    discordChannelId: unescapeSpreadsheetCell(row[9]).trim() || null,
    proposedFullName: unescapeSpreadsheetCell(row[10]).trim(),
    proposedTeam: unescapeSpreadsheetCell(row[11]).trim(),
    proposedSchool: unescapeSpreadsheetCell(row[12]).trim(),
    proposedCourse: unescapeSpreadsheetCell(row[13]).trim(),
    proposedStartDate: (row[14] ?? "").trim(),
    proposedRequiredMinutes: Number.isFinite(reqMins) && reqMins > 0 ? Math.trunc(reqMins) : 29160,
    proposedSupervisorId: unescapeSpreadsheetCell(row[16]).trim(),
    reviewedBy: unescapeSpreadsheetCell(row[17]).trim() || null,
    reviewedAt: (row[18] ?? "").trim() || null,
    reviewNotes: unescapeSpreadsheetCell(row[19]).trim() || null,
    createdAt: (row[20] ?? "").trim(),
    updatedAt: (row[21] ?? "").trim(),
  };
}

export class SheetsRegistrationRequestRepository {
  constructor(private readonly transport: SheetsTransport) {}

  private async readAllIndexed(): Promise<Array<{ rowNumber: number; record: RegistrationRequest }>> {
    const rows = await this.transport.getValues(getTabFullRange(SHEET_TABS.REGISTRATION_REQUESTS));
    validateSheetHeaders(SHEET_TABS.REGISTRATION_REQUESTS, rows[0]);
    const out: Array<{ rowNumber: number; record: RegistrationRequest }> = [];
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.every((c) => !c || c.trim() === "")) continue;
      out.push({ rowNumber: i + 1, record: deserializeRegistrationRequest(r) });
    }
    return out;
  }

  public async listAll(): Promise<RegistrationRequest[]> {
    return (await this.readAllIndexed()).map((i) => i.record);
  }

  public async findById(requestId: string): Promise<RegistrationRequest | null> {
    return (await this.readAllIndexed()).find((i) => i.record.requestId === requestId)?.record ?? null;
  }

  public async findPendingByDiscordUserId(discordUserId: string): Promise<RegistrationRequest | null> {
    return (
      (await this.readAllIndexed()).find(
        (i) => i.record.discordUserId === discordUserId && i.record.status === "PENDING",
      )?.record ?? null
    );
  }

  public async listQueuedForNotification(): Promise<RegistrationRequest[]> {
    return (await this.readAllIndexed())
      .map((i) => i.record)
      .filter((r) => r.status === "PENDING" && r.notificationState === "QUEUED");
  }

  public async upsertRequest(req: RegistrationRequest): Promise<RegistrationRequest> {
    const indexed = await this.readAllIndexed();
    const existing = indexed.find((i) => i.record.requestId === req.requestId);
    const serialized = serializeRegistrationRequest(req);
    if (existing) {
      await this.transport.updateRow(
        getTabRowRange(SHEET_TABS.REGISTRATION_REQUESTS, existing.rowNumber),
        serialized,
      );
    } else {
      await this.transport.appendRow(
        getTabFullRange(SHEET_TABS.REGISTRATION_REQUESTS),
        serialized,
      );
    }
    return req;
  }
}

export class RegistrationOnboardingService {
  constructor(
    private readonly deps: {
      readonly registrations: SheetsRegistrationRequestRepository;
      readonly users: Pick<SheetsUserRepository, "listAll" | "findByInternId" | "findByDiscordUserId" | "upsertUser">;
      readonly adminAudit: Pick<SheetsAdminAuditRepository, "verifyAvailable" | "findByIdempotencyKey" | "append">;
      readonly adminServices?: AdminMutationServices;
      readonly locks: WriteLockManager;
      readonly nowIso?: () => string;
    },
  ) {}

  /**
   * Creates or retrieves a deduplicated PENDING registration request for an
   * eligible unregistered Discord member. Never creates duplicate PENDING rows
   * on repeated logins, and queues durable JOEY notification delivery.
   */
  public async createOrRetrievePendingRequest(input: {
    discordUserId: string;
    discordUsername: string;
    guildNickname: string;
    guildId: string;
    matchedRoleIds: readonly string[];
  }): Promise<{ request: RegistrationRequest; created: boolean }> {
    const now = (this.deps.nowIso ?? (() => new Date().toISOString()))();
    return this.deps.locks.withNamedLock("tab:registration_requests", async () => {
      const existingAccount = await this.deps.users.findByDiscordUserId(input.discordUserId);
      if (existingAccount) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.CONFLICT,
          message: "This Discord account is already provisioned in HIRAIYA DTR.",
          statusCode: 409,
        });
      }

      const existingPending = await this.deps.registrations.findPendingByDiscordUserId(
        input.discordUserId,
      );
      if (existingPending) {
        return { request: existingPending, created: false };
      }

      const created: RegistrationRequest = {
        requestId: `REG-${crypto.randomUUID()}`,
        discordUserId: input.discordUserId.trim(),
        discordUsername: input.discordUsername.trim().slice(0, 64),
        guildNickname: input.guildNickname.trim().slice(0, 64),
        guildId: input.guildId.trim(),
        matchedRoleIds: [...input.matchedRoleIds],
        status: "PENDING",
        notificationState: "QUEUED",
        discordMessageId: null,
        discordChannelId: null,
        proposedFullName: "",
        proposedTeam: "",
        proposedSchool: "",
        proposedCourse: "",
        proposedStartDate: "",
        proposedRequiredMinutes: 29_160,
        proposedSupervisorId: "",
        reviewedBy: null,
        reviewedAt: null,
        reviewNotes: null,
        createdAt: now,
        updatedAt: now,
      };
      await this.deps.registrations.upsertRequest(created);
      return { request: created, created: true };
    });
  }

  public async markNotificationDelivered(input: {
    requestId: string;
    discordMessageId: string;
    discordChannelId: string;
    state?: RegistrationNotificationState;
  }): Promise<RegistrationRequest> {
    const now = (this.deps.nowIso ?? (() => new Date().toISOString()))();
    return this.deps.locks.withNamedLock("tab:registration_requests", async () => {
      const existing = await this.deps.registrations.findById(input.requestId);
      if (!existing) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.NOT_FOUND,
          message: "Registration request not found.",
          statusCode: 404,
        });
      }
      if (existing.notificationState === "SENT" && existing.discordMessageId) {
        return existing;
      }
      const updated: RegistrationRequest = {
        ...existing,
        notificationState: input.state ?? "SENT",
        discordMessageId: input.discordMessageId,
        discordChannelId: input.discordChannelId,
        updatedAt: now,
      };
      return this.deps.registrations.upsertRequest(updated);
    });
  }

  /**
   * Records an authorized reviewer's APPROVE or DENY decision atomically under
   * lock with live RBAC (`ONBOARDING_REVIEW` or `ADMIN`), anti-self-approval,
   * conflict protection against simultaneous conflicting decisions, and
   * `Admin Audit Logs` persistence. Does NOT activate an incomplete profile.
   */
  public async reviewRegistrationRequest(input: {
    requestId: string;
    reviewerUserId: string;
    decision: "APPROVED" | "DENIED";
    reviewNotes?: string;
    idempotencyKey?: string | null;
  }): Promise<{ request: RegistrationRequest; idempotentReplay: boolean }> {
    const now = (this.deps.nowIso ?? (() => new Date().toISOString()))();
    return this.deps.locks.withNamedLock("tab:registration_requests", async () => {
      await this.deps.adminAudit.verifyAvailable();

      const reviewer = await this.deps.users.findByInternId(input.reviewerUserId);
      const target = await this.deps.registrations.findById(input.requestId);
      if (!target) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.NOT_FOUND,
          message: "Registration request not found.",
          statusCode: 404,
        });
      }

      const authCheck = canReviewRegistrationRequest(reviewer, target.discordUserId);
      if (!authCheck.allowed) {
        throw new SheetsDataError({
          code:
            authCheck.code === "SELF_APPROVAL_FORBIDDEN"
              ? API_ERROR_CODES.SELF_APPROVAL_FORBIDDEN
              : API_ERROR_CODES.FORBIDDEN,
          message: authCheck.reason,
          statusCode: 403,
        });
      }

      // Already decided: idempotent replay only if same decision by same reviewer;
      // otherwise 409 CONFLICT prevents simultaneous conflicting approve/deny races!
      if (target.status !== "PENDING") {
        if (target.status === input.decision && target.reviewedBy === reviewer!.internId) {
          return { request: target, idempotentReplay: true };
        }
        throw new SheetsDataError({
          code: API_ERROR_CODES.CONFLICT,
          message: `Registration request was already ${target.status} by ${target.reviewedBy ?? "another reviewer"}.`,
          statusCode: 409,
        });
      }

      const updated: RegistrationRequest = {
        ...target,
        status: input.decision,
        reviewedBy: reviewer!.internId,
        reviewedAt: now,
        reviewNotes: input.reviewNotes?.trim() || null,
        updatedAt: now,
      };

      const opId = `REG-OP-${crypto.randomUUID()}`;
      const action = input.decision === "APPROVED" ? "REGISTRATION_APPROVE" : "REGISTRATION_DENY";
      await this.deps.adminAudit.append({
        eventId: `ADM-EVT-${crypto.randomUUID()}`,
        operationId: opId,
        operationState: "APPLIED",
        actorUserId: reviewer!.internId,
        entityType: "REGISTRATION_REQUEST",
        entityId: updated.requestId,
        action,
        beforeJson: JSON.stringify({ status: target.status }),
        afterJson: JSON.stringify({ status: updated.status, reviewedBy: updated.reviewedBy }),
        reason: updated.reviewNotes ?? `Registration request ${input.decision.toLowerCase()}`,
        idempotencyKey: input.idempotencyKey ?? null,
        payloadHash: null,
        createdAt: now,
      });

      await this.deps.registrations.upsertRequest(updated);
      return { request: updated, idempotentReplay: false };
    });
  }

  /**
   * Activates an APPROVED registration request into an ACTIVE `INTERN` profile
   * ONLY after all mandatory profile fields (verified full name, team, school,
   * course, start date, required hours, assigned supervisor, unique Discord ID)
   * are provided and validated.
   */
  public async activateApprovedIntern(input: {
    requestId: string;
    actorUserId: string;
    internId: string;
    fullName: string;
    email?: string;
    school: string;
    course: string;
    team: string;
    supervisorId: string;
    requiredMinutes: number;
    startDate: string;
    idempotencyKey?: string | null;
    reason?: string;
  }): Promise<{ user: InternProfile; request: RegistrationRequest }> {
    if (!this.deps.adminServices) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message: "Admin mutation services are not configured for intern activation.",
        statusCode: 500,
      });
    }
    const target = await this.deps.registrations.findById(input.requestId);
    if (!target) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.NOT_FOUND,
        message: "Registration request not found.",
        statusCode: 404,
      });
    }
    if (target.status !== "APPROVED") {
      throw new SheetsDataError({
        code: API_ERROR_CODES.CONFLICT,
        message: `Only APPROVED registration requests can be activated (current status: ${target.status}).`,
        statusCode: 409,
      });
    }

    const actor = await this.deps.users.findByInternId(input.actorUserId);
    const authCheck = canReviewRegistrationRequest(actor, target.discordUserId);
    if (!authCheck.allowed) {
      throw new SheetsDataError({
        code:
          authCheck.code === "SELF_APPROVAL_FORBIDDEN"
            ? API_ERROR_CODES.SELF_APPROVAL_FORBIDDEN
            : API_ERROR_CODES.FORBIDDEN,
        message: authCheck.reason,
        statusCode: 403,
      });
    }

    if (
      !input.fullName.trim() ||
      !input.team.trim() ||
      !input.school.trim() ||
      !input.course.trim() ||
      !input.startDate.trim() ||
      !input.supervisorId.trim() ||
      input.requiredMinutes < 60
    ) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.INCOMPLETE_PROFILE,
        message:
          "Cannot activate intern with an incomplete profile. Verified full name, team, school, course, start date, required hours, and assigned supervisor are all required.",
        statusCode: 400,
      });
    }

    // Activate strictly as INTERN (never elevating to SUPERVISOR or ADMIN!)
    const created = await executeAdminUserMutation(this.deps.adminServices, {
      mode: "create_only",
      actorUserId: actor!.role === "ADMIN" ? actor!.internId : actor!.internId,
      idempotencyKey: input.idempotencyKey ?? `activate-${target.requestId}`,
      internId: input.internId,
      discordUserId: target.discordUserId,
      fullName: input.fullName.trim(),
      email: input.email,
      school: input.school.trim(),
      course: input.course.trim(),
      team: input.team.trim(),
      role: "INTERN",
      canEditAttendance: false,
      supervisorId: input.supervisorId.trim(),
      requiredMinutes: input.requiredMinutes,
      startDate: input.startDate.trim(),
      status: "ACTIVE",
      reason: input.reason ?? `Activated from approved registration request ${target.requestId}`,
    });

    const now = (this.deps.nowIso ?? (() => new Date().toISOString()))();
    const updatedReq: RegistrationRequest = {
      ...target,
      proposedFullName: created.user.fullName,
      proposedTeam: created.user.team,
      proposedSchool: created.user.school,
      proposedCourse: created.user.course,
      proposedStartDate: created.user.startDate,
      proposedRequiredMinutes: created.user.requiredMinutes,
      proposedSupervisorId: created.user.supervisorId ?? "",
      updatedAt: now,
    };
    await this.deps.registrations.upsertRequest(updatedReq);
    return { user: created.user, request: updatedReq };
  }
}

export { columnIndexToA1, SHEET_SCHEMAS };
