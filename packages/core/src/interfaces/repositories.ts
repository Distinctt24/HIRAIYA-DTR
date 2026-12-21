import type {
  AdjustmentLog,
  AdminAuditEvent,
  AttendanceSession,
  CorrectionRequest,
  DailySummary,
  HolidayEntry,
  InternProfile,
  InternshipProgress,
} from "../types/index";

/**
 * Storage-agnostic repository interfaces.
 * Phase 7 will implement these against Google Sheets API v4 (Service Account).
 */

export interface WriteLockManager {
  withInternLock<T>(internId: string, operation: () => Promise<T>): Promise<T>;
  withNamedLock<T>(lockName: string, operation: () => Promise<T>): Promise<T>;
  withGlobalLock<T>(operation: () => Promise<T>): Promise<T>;
}

export interface IdempotencyStore {
  findSessionByIdempotencyKey(key: string): Promise<AttendanceSession | null>;
  findSessionByTimeOutIdempotencyKey(key: string): Promise<AttendanceSession | null>;
}

export interface UserRepository {
  findByInternId(internId: string): Promise<InternProfile | null>;
  findByDiscordUserId(discordUserId: string): Promise<InternProfile | null>;
  listAll(): Promise<InternProfile[]>;
  listBySupervisorId(supervisorId: string): Promise<InternProfile[]>;
  upsertUser(profile: InternProfile): Promise<InternProfile>;
}

export interface AttendanceRepository extends IdempotencyStore {
  listSessionsByIntern(internId: string, monthKey?: string): Promise<AttendanceSession[]>;
  findActiveSession(internId: string): Promise<AttendanceSession | null>;
  appendSession(session: AttendanceSession): Promise<AttendanceSession>;
  updateSession(session: AttendanceSession): Promise<AttendanceSession>;
  listDailySummaries(internId: string, monthKey?: string): Promise<DailySummary[]>;
  upsertDailySummaries(summaries: DailySummary[]): Promise<void>;
  replaceDailySummariesForIntern(internId: string, summaries: DailySummary[]): Promise<void>;
  getProgress(internId: string): Promise<InternshipProgress | null>;
  upsertProgress(progress: InternshipProgress): Promise<void>;
}

export interface CorrectionRepository {
  listByIntern(internId: string): Promise<CorrectionRequest[]>;
  listByInternIds(internIds: string[]): Promise<CorrectionRequest[]>;
  findById(requestId: string): Promise<CorrectionRequest | null>;
  findByIdempotencyKey(key: string): Promise<CorrectionRequest | null>;
  findByReviewIdempotencyKey(key: string): Promise<CorrectionRequest | null>;
  create(request: CorrectionRequest): Promise<CorrectionRequest>;
  update(request: CorrectionRequest): Promise<CorrectionRequest>;
}

export interface AuditLogRepository {
  append(log: AdjustmentLog): Promise<AdjustmentLog>;
  findByIdempotencyKey(key: string): Promise<AdjustmentLog | null>;
  listByIntern(internId: string): Promise<AdjustmentLog[]>;
  listByInternIds(internIds: string[]): Promise<AdjustmentLog[]>;
}

export interface HolidayRepository {
  listAll(): Promise<HolidayEntry[]>;
  saveAll(holidays: HolidayEntry[]): Promise<void>;
}

export interface AdminAuditRepository {
  verifyAvailable(): Promise<void>;
  append(event: AdminAuditEvent): Promise<AdminAuditEvent>;
  listAll(): Promise<AdminAuditEvent[]>;
  findByIdempotencyKey(key: string): Promise<AdminAuditEvent[]>;
}
