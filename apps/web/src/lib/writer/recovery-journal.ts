import fs from "node:fs";
import path from "node:path";
import type { WriteCommandOperationType, WriteCommandState } from "@hiraiya/core";

export interface JournalOperationRecord {
  readonly commandId: string;
  readonly idempotencyKey: string;
  readonly scopeKey: string;
  readonly operationType: WriteCommandOperationType;
  readonly actorUserId: string;
  readonly payloadSha256: string;
  readonly state: WriteCommandState;
  readonly expiresAt: string;
  readonly dispatchedAt: string | null;
  readonly updatedAt: string;
  readonly statusCode: number;
  readonly resultData: Readonly<Record<string, unknown>> | null;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
}

export interface RecoveryJournalStore {
  getByIdempotencyKey(idempotencyKey: string): JournalOperationRecord | null;
  getByCommandId(commandId: string): JournalOperationRecord | null;
  upsert(record: JournalOperationRecord): void;
  listByState(state: WriteCommandState): JournalOperationRecord[];
  isScopeQuarantined(scopeKey: string): JournalOperationRecord | null;
  clearQuarantine(idempotencyKey: string, resolution: {
    state: "SUCCEEDED" | "FAILED";
    statusCode: number;
    resultData?: Readonly<Record<string, unknown>> | null;
    errorCode?: string | null;
    errorMessage?: string | null;
    nowIso?: string;
  }): JournalOperationRecord | null;
}

function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    return code === "EPERM";
  }
}

/**
 * OS-level exclusive lock file enforcing the single-writer process invariant on
 * the Windows PC host independently of Task Scheduler or Redis lease TTLs.
 */
export class ProcessSingleWriterLock {
  private readonly lockFilePath: string;
  private readonly ownerId: string;
  private acquired = false;

  constructor(lockFilePath: string, ownerId: string) {
    this.lockFilePath = lockFilePath;
    this.ownerId = ownerId;
  }

  public acquire(options?: { allowOperatorStaleLockRecovery?: boolean }): void {
    if (this.acquired) return;
    fs.mkdirSync(path.dirname(this.lockFilePath), { recursive: true });

    const payload = JSON.stringify({
      pid: process.pid,
      ownerId: this.ownerId,
      startedAt: new Date().toISOString(),
    });

    try {
      const fd = fs.openSync(this.lockFilePath, "wx");
      try {
        fs.writeFileSync(fd, payload, "utf8");
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      this.acquired = true;
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "EEXIST") throw err;
    }

    // Lock file exists — verify whether the recorded PID is still alive
    let existingPid = -1;
    try {
      const raw = fs.readFileSync(this.lockFilePath, "utf8");
      const parsed = JSON.parse(raw) as { pid?: number };
      existingPid = typeof parsed.pid === "number" ? parsed.pid : -1;
    } catch {
      existingPid = -1;
    }

    if (existingPid > 0 && isProcessAlive(existingPid)) {
      throw new Error(
        `Duplicate PC writer prevented: another writer instance (PID ${existingPid}) holds ${this.lockFilePath}.`,
      );
    }

    // Never silently delete a stale lock after abnormal termination without explicit
    // operator recovery confirmation (ensures prior recovery journal is inspected first).
    if (!options?.allowOperatorStaleLockRecovery) {
      throw new Error(
        `Stale writer lock detected at ${this.lockFilePath} (previous PID ${existingPid} is not running). Confirm no writer is active, inspect the recovery journal, and start with --recover-stale-lock.`,
      );
    }

    try {
      fs.unlinkSync(this.lockFilePath);
    } catch {
      // Ignore race; next openSync("wx") will fail closed if another process won
    }

    const fd = fs.openSync(this.lockFilePath, "wx");
    try {
      fs.writeFileSync(fd, payload, "utf8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    this.acquired = true;
  }

  public release(): void {
    if (!this.acquired) return;
    this.acquired = false;
    try {
      const raw = fs.readFileSync(this.lockFilePath, "utf8");
      const parsed = JSON.parse(raw) as { ownerId?: string };
      if (parsed.ownerId === this.ownerId) {
        fs.unlinkSync(this.lockFilePath);
      }
    } catch {
      // Best-effort cleanup on shutdown
    }
  }
}

/**
 * In-memory recovery journal for deterministic offline testing.
 */
export class InMemoryRecoveryJournal implements RecoveryJournalStore {
  private readonly byIdempotencyKey = new Map<string, JournalOperationRecord>();
  private readonly byCommandId = new Map<string, string>();

  public getByIdempotencyKey(idempotencyKey: string): JournalOperationRecord | null {
    return this.byIdempotencyKey.get(idempotencyKey) ?? null;
  }

  public getByCommandId(commandId: string): JournalOperationRecord | null {
    const key = this.byCommandId.get(commandId);
    return key ? (this.byIdempotencyKey.get(key) ?? null) : null;
  }

  public upsert(record: JournalOperationRecord): void {
    this.byIdempotencyKey.set(record.idempotencyKey, record);
    this.byCommandId.set(record.commandId, record.idempotencyKey);
  }

  public listByState(state: WriteCommandState): JournalOperationRecord[] {
    return Array.from(this.byIdempotencyKey.values()).filter((r) => r.state === state);
  }

  public isScopeQuarantined(scopeKey: string): JournalOperationRecord | null {
    const isSharedScope = (s: string) =>
      s === "global" || s === "global:holidays" || s === "tab:interns";
    for (const rec of this.byIdempotencyKey.values()) {
      if (rec.state !== "AMBIGUOUS") continue;
      if (
        rec.scopeKey === scopeKey ||
        isSharedScope(rec.scopeKey) ||
        isSharedScope(scopeKey)
      ) {
        return rec;
      }
    }
    return null;
  }

  public clearQuarantine(
    idempotencyKey: string,
    resolution: {
      state: "SUCCEEDED" | "FAILED";
      statusCode: number;
      resultData?: Readonly<Record<string, unknown>> | null;
      errorCode?: string | null;
      errorMessage?: string | null;
      nowIso?: string;
    },
  ): JournalOperationRecord | null {
    const existing = this.byIdempotencyKey.get(idempotencyKey);
    if (!existing) return null;
    const updated: JournalOperationRecord = {
      ...existing,
      state: resolution.state,
      statusCode: resolution.statusCode,
      resultData: resolution.resultData ?? existing.resultData,
      errorCode: resolution.errorCode ?? null,
      errorMessage: resolution.errorMessage ?? null,
      updatedAt: resolution.nowIso ?? new Date().toISOString(),
    };
    this.upsert(updated);
    return updated;
  }
}

/**
 * Durable local JSON recovery journal using atomic temp-file + fsync + rename.
 *
 * IMPORTANT: Google Sheets remains the sole authoritative attendance database.
 * This local journal stores supporting operational crash-recovery intent only
 * (never an independent authoritative attendance store).
 */
export class FileRecoveryJournal extends InMemoryRecoveryJournal {
  private readonly filePath: string;

  constructor(filePath: string) {
    super();
    this.filePath = filePath;
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    if (!fs.existsSync(this.filePath)) return;
    const raw = fs.readFileSync(this.filePath, "utf8");
    const parsed = JSON.parse(raw) as { records?: JournalOperationRecord[] };
    if (Array.isArray(parsed.records)) {
      for (const rec of parsed.records) {
        super.upsert(rec);
      }
    }
  }

  private persistToDisk(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.tmp.${process.pid}`;
    const allRecords: JournalOperationRecord[] = [];
    for (const state of [
      "QUEUED",
      "CLAIMED",
      "EXECUTING",
      "SUCCEEDED",
      "FAILED",
      "EXPIRED",
      "AMBIGUOUS",
    ] as const) {
      allRecords.push(...this.listByState(state));
    }
    const serialized = JSON.stringify(
      { version: 1, updatedAt: new Date().toISOString(), records: allRecords },
      null,
      2,
    );
    const fd = fs.openSync(tmpPath, "w");
    try {
      fs.writeFileSync(fd, serialized, "utf8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpPath, this.filePath);
  }

  public override upsert(record: JournalOperationRecord): void {
    super.upsert(record);
    this.persistToDisk();
  }

  public override clearQuarantine(
    idempotencyKey: string,
    resolution: Parameters<InMemoryRecoveryJournal["clearQuarantine"]>[1],
  ): JournalOperationRecord | null {
    const updated = super.clearQuarantine(idempotencyKey, resolution);
    if (updated) {
      this.persistToDisk();
    }
    return updated;
  }
}
