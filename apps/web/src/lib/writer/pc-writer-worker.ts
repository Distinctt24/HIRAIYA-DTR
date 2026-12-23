import crypto from "node:crypto";
import {
  API_ERROR_CODES,
  isWriteCommandExpired,
  type InternProfile,
  type SignedWriteCommandEnvelope,
  type SignedWriteResultEnvelope,
  type WriteCommandOperationType,
} from "@hiraiya/core";
import {
  createSignedWriteResult,
  verifySignedWriteCommand,
} from "./command-signing";
import { SheetsDataError } from "@/lib/sheets/errors";
import type {
  JournalOperationRecord,
  ProcessSingleWriterLock,
  RecoveryJournalStore,
} from "./recovery-journal";
import {
  DEFAULT_WRITER_LEASE_RENEW_INTERVAL_MS,
  type ClaimedStreamEntry,
  type UpstashWriteCommandQueue,
} from "./upstash-command-queue";

export interface AuthoritativeActorLookup {
  findById(userId: string): Promise<InternProfile | null>;
}

export type ReconciledOutcome =
  | { status: "COMMITTED"; statusCode: number; resultData: Readonly<Record<string, unknown>> }
  | { status: "NOT_COMMITTED"; safeToClear: boolean; reason?: string }
  | { status: "UNKNOWN"; reason: string };

export interface WriteExecutionResult {
  readonly statusCode: number;
  readonly resultData: Readonly<Record<string, unknown>>;
}

export interface PcWriterDependencies {
  readonly queue: UpstashWriteCommandQueue;
  readonly journal: RecoveryJournalStore;
  readonly users: AuthoritativeActorLookup;
  readonly signingSecret: string;
  readonly namespace: string;
  readonly ownerId?: string;
  readonly processLock?: ProcessSingleWriterLock;
  readonly nowMs?: () => number;
  readonly leaseRenewIntervalMs?: number;
  /**
   * Executes the validated, authorized mutation against Google Sheets via existing
   * domain services (`AttendanceDataService`, admin services, etc.).
   */
  readonly executeMutation: (
    command: SignedWriteCommandEnvelope,
    actor: InternProfile,
  ) => Promise<WriteExecutionResult>;
  /**
   * Deterministic readback reconciler that inspects authoritative Google Sheets
   * after an uncertain timeout/crash to determine whether `idempotencyKey` committed.
   */
  readonly reconcileAmbiguous?: (
    record: JournalOperationRecord,
  ) => Promise<ReconciledOutcome>;
}

const REQUIRED_ROLE_BY_OP: Record<WriteCommandOperationType, readonly InternProfile["role"][]> = {
  TIME_IN: ["INTERN"],
  TIME_OUT: ["INTERN"],
  SHIFT_BREAK_OUT: ["INTERN"],
  SHIFT_LUNCH_BREAK_OUT: ["INTERN"],
  SHIFT_BREAK_1_OUT: ["INTERN"],
  SHIFT_BREAK_2_OUT: ["INTERN"],
  SHIFT_BREAK_IN: ["INTERN"],
  SHIFT_PAUSE: ["INTERN"],
  SHIFT_RESUME: ["INTERN"],
  SUBMIT_CORRECTION: ["INTERN"],
  REVIEW_CORRECTION: ["SUPERVISOR"],
  SUPERVISOR_ADD_SESSION: ["SUPERVISOR"],
  SUPERVISOR_EDIT_SESSION: ["SUPERVISOR"],
  ADMIN_CREATE_USER: ["ADMIN"],
  ADMIN_UPDATE_USER: ["ADMIN"],
  ADMIN_UPDATE_HOLIDAYS: ["ADMIN"],
  CREATE_REGISTRATION_REQUEST: ["INTERN", "SUPERVISOR", "ADMIN"],
  REVIEW_REGISTRATION_REQUEST: ["INTERN", "SUPERVISOR", "ADMIN"],
  MARK_REGISTRATION_NOTIFIED: ["INTERN", "SUPERVISOR", "ADMIN"],
  ACTIVATE_APPROVED_INTERN: ["ADMIN"],
};

function isDefiniteDomainError(err: unknown): err is SheetsDataError {
  return (
    err instanceof SheetsDataError &&
    err.statusCode >= 400 &&
    err.statusCode < 500 &&
    err.code !== API_ERROR_CODES.STORAGE_UNAVAILABLE
  );
}

/**
 * Single authoritative outbound-only PC writer worker.
 *
 * Enforces:
 * 1. OS-level single-writer lock + exclusive Redis writer lease.
 * 2. HMAC-SHA256 command signature + namespace + payload hash verification.
 * 3. Durable write-intent persistence BEFORE dispatching Google Sheets writes.
 * 4. Strict command expiry check BEFORE starting new mutations, while still
 *    reconciling already-dispatched mutations even if expiry passes mid-flight.
 * 5. Live authoritative RBAC & supervisor-assignment revalidation from `Interns`.
 * 6. Quarantine of unresolved `AMBIGUOUS` scopes (never blindly retrying with a
 *    new idempotency key or executing conflicting work).
 */
export class PcAuthoritativeWriterWorker {
  public readonly ownerId: string;
  private readonly deps: PcWriterDependencies;
  private readonly nowMs: () => number;
  private readonly leaseRenewIntervalMs: number;
  private started = false;
  private lastLeaseRenewMs = 0;

  constructor(deps: PcWriterDependencies) {
    this.deps = deps;
    this.ownerId = deps.ownerId ?? `pc-writer-${crypto.randomUUID()}`;
    this.nowMs = deps.nowMs ?? (() => Date.now());
    this.leaseRenewIntervalMs =
      deps.leaseRenewIntervalMs ?? DEFAULT_WRITER_LEASE_RENEW_INTERVAL_MS;
  }

  public async start(options?: {
    allowOperatorStaleLockRecovery?: boolean;
    pollIntervalMs?: number;
  }): Promise<void> {
    if (this.started) return;

    // 1. OS-level single-writer process lock (fails closed on stale lock without explicit recovery flag)
    this.deps.processLock?.acquire({
      allowOperatorStaleLockRecovery: options?.allowOperatorStaleLockRecovery,
    });

    try {
      // 2. Ensure consumer group & acquire exclusive Redis writer lease
      await this.deps.queue.ensureConsumerGroup();
      const acquired = await this.deps.queue.acquireWriterLease(this.ownerId, this.nowMs(), {
        pollIntervalMs: options?.pollIntervalMs ?? 10_000,
        ready: true,
      });
      if (!acquired) {
        throw new SheetsDataError({
          code: API_ERROR_CODES.CONFLICT,
          message:
            "Duplicate PC writer prevented: another active writer holds the Redis writer lease.",
          statusCode: 409,
        });
      }
      this.lastLeaseRenewMs = this.nowMs();
      this.started = true;

      // 3. Reconcile any leftover EXECUTING records from a prior crash before accepting new writes
      await this.reconcileInFlightJournalRecords();
    } catch (err) {
      this.deps.processLock?.release();
      throw err;
    }
  }

  public async stop(): Promise<void> {
    if (!this.started) {
      this.deps.processLock?.release();
      return;
    }
    this.started = false;
    await this.deps.queue.releaseWriterLease(this.ownerId);
    this.deps.processLock?.release();
  }

  public async ensureLeaseFresh(pollIntervalMs = 10_000): Promise<boolean> {
    const now = this.nowMs();
    if (now - this.lastLeaseRenewMs < this.leaseRenewIntervalMs) {
      return true;
    }
    const renewed = await this.deps.queue.renewWriterLease(this.ownerId, now, {
      pollIntervalMs,
      ready: true,
    });
    if (renewed) {
      this.lastLeaseRenewMs = now;
    }
    return renewed;
  }

  /**
   * Reconciles durable `EXECUTING` records left behind after a sudden crash or
   * host reboot against authoritative Google Sheets readback.
   */
  public async reconcileInFlightJournalRecords(): Promise<void> {
    const executing = this.deps.journal.listByState("EXECUTING");
    for (const record of executing) {
      await this.reconcileJournalRecord(record);
    }
  }

  private async reconcileJournalRecord(record: JournalOperationRecord): Promise<JournalOperationRecord> {
    const nowIso = new Date(this.nowMs()).toISOString();
    if (!this.deps.reconcileAmbiguous) {
      const quarantined: JournalOperationRecord = {
        ...record,
        state: "AMBIGUOUS",
        statusCode: 503,
        errorCode: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        errorMessage:
          "Previous write outcome is ambiguous after interruption; scope quarantined pending controlled reconciliation.",
        updatedAt: nowIso,
      };
      this.deps.journal.upsert(quarantined);
      await this.saveSignedResultFromRecord(quarantined);
      return quarantined;
    }

    try {
      const outcome = await this.deps.reconcileAmbiguous(record);
      if (outcome.status === "COMMITTED") {
        const resolved: JournalOperationRecord = {
          ...record,
          state: "SUCCEEDED",
          statusCode: outcome.statusCode,
          resultData: outcome.resultData,
          errorCode: null,
          errorMessage: null,
          updatedAt: nowIso,
        };
        this.deps.journal.upsert(resolved);
        await this.saveSignedResultFromRecord(resolved);
        return resolved;
      }
      if (outcome.status === "NOT_COMMITTED" && outcome.safeToClear) {
        const failed: JournalOperationRecord = {
          ...record,
          state: "FAILED",
          statusCode: 503,
          resultData: null,
          errorCode: API_ERROR_CODES.STORAGE_UNAVAILABLE,
          errorMessage:
            outcome.reason ??
            "Interrupted write confirmed not committed after transport timeout window; safe to retry with the same operation.",
          updatedAt: nowIso,
        };
        this.deps.journal.upsert(failed);
        await this.saveSignedResultFromRecord(failed);
        return failed;
      }

      // Absence of a record on a single readback is NOT sufficient to prove an earlier
      // submitted write can never commit — keep scope quarantined as AMBIGUOUS!
      const quarantined: JournalOperationRecord = {
        ...record,
        state: "AMBIGUOUS",
        statusCode: 503,
        errorCode: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        errorMessage:
          (outcome.status === "UNKNOWN" || outcome.status === "NOT_COMMITTED"
            ? outcome.reason
            : undefined) || "Write outcome could not be safely confirmed; scope quarantined.",
        updatedAt: nowIso,
      };
      this.deps.journal.upsert(quarantined);
      await this.saveSignedResultFromRecord(quarantined);
      return quarantined;
    } catch {
      const quarantined: JournalOperationRecord = {
        ...record,
        state: "AMBIGUOUS",
        statusCode: 503,
        errorCode: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        errorMessage: "Reconciliation readback failed; scope quarantined until Google Sheets is reachable.",
        updatedAt: nowIso,
      };
      this.deps.journal.upsert(quarantined);
      await this.saveSignedResultFromRecord(quarantined);
      return quarantined;
    }
  }

  /**
   * Runs one bounded poll cycle: verifies lease freshness, reclaims abandoned
   * pending entries if requested, claims new entries, and processes them serially.
   */
  public async processCycle(options?: {
    reclaimPending?: boolean;
    minIdleMs?: number;
    batchSize?: number;
  }): Promise<SignedWriteResultEnvelope[]> {
    if (!this.started) {
      throw new Error("PcAuthoritativeWriterWorker must be started before processing commands.");
    }
    const leaseOk = await this.ensureLeaseFresh();
    if (!leaseOk) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message: "Writer lease lost; halting command consumption immediately to prevent split-brain.",
        statusCode: 503,
      });
    }

    const entries: ClaimedStreamEntry[] = [];
    if (options?.reclaimPending) {
      const reclaimed = await this.deps.queue.reclaimPendingCommands(
        this.ownerId,
        options.minIdleMs ?? 30_000,
        options.batchSize ?? 10,
      );
      entries.push(...reclaimed);
    }

    const claimed = await this.deps.queue.claimNewCommands(
      this.ownerId,
      options?.batchSize ?? 5,
    );
    entries.push(...claimed);

    const results: SignedWriteResultEnvelope[] = [];
    for (const entry of entries) {
      const result = await this.processEntry(entry);
      results.push(result);
    }
    return results;
  }

  public async processEntry(entry: ClaimedStreamEntry): Promise<SignedWriteResultEnvelope> {
    const cmd = entry.envelope;
    const now = this.nowMs();
    const nowIso = new Date(now).toISOString();

    // 1. Cryptographic signature & namespace verification
    const sigCheck = verifySignedWriteCommand(cmd, {
      signingSecret: this.deps.signingSecret,
      expectedNamespace: this.deps.namespace,
    });
    if (!sigCheck.valid) {
      const rejected = createSignedWriteResult({
        commandId: cmd.commandId,
        idempotencyKey: cmd.idempotencyKey,
        namespace: this.deps.namespace,
        actorUserId: cmd.actorUserId,
        operationType: cmd.operationType,
        state: "FAILED",
        statusCode: 401,
        errorCode: API_ERROR_CODES.UNAUTHORIZED,
        errorMessage: `Rejected untrusted write command: ${sigCheck.reason}`,
        signingSecret: this.deps.signingSecret,
        nowMs: now,
      });
      await this.deps.queue.saveResult(rejected);
      await this.deps.queue.acknowledgeAndPruneTerminalEntry(entry.streamEntryId);
      return rejected;
    }

    // 2. Durable journal lookup by logical idempotencyKey
    const existing = this.deps.journal.getByIdempotencyKey(cmd.idempotencyKey);
    if (existing) {
      if (existing.payloadSha256 !== cmd.payloadSha256) {
        const conflict = createSignedWriteResult({
          commandId: cmd.commandId,
          idempotencyKey: cmd.idempotencyKey,
          namespace: this.deps.namespace,
          actorUserId: cmd.actorUserId,
          operationType: cmd.operationType,
          state: "FAILED",
          statusCode: 409,
          errorCode: API_ERROR_CODES.IDEMPOTENCY_CONFLICT,
          errorMessage: "Idempotency key was already used with a different payload.",
          signingSecret: this.deps.signingSecret,
          nowMs: now,
        });
        await this.deps.queue.saveResult(conflict);
        await this.deps.queue.acknowledgeAndPruneTerminalEntry(entry.streamEntryId);
        return conflict;
      }

      if (existing.state === "SUCCEEDED") {
        const replayed = createSignedWriteResult({
          commandId: cmd.commandId,
          idempotencyKey: cmd.idempotencyKey,
          namespace: this.deps.namespace,
          actorUserId: cmd.actorUserId,
          operationType: cmd.operationType,
          state: "SUCCEEDED",
          statusCode: existing.statusCode,
          resultData: { ...(existing.resultData ?? {}), idempotentReplay: true },
          signingSecret: this.deps.signingSecret,
          nowMs: now,
        });
        await this.deps.queue.saveResult(replayed);
        await this.deps.queue.acknowledgeAndPruneTerminalEntry(entry.streamEntryId);
        return replayed;
      }

      if (existing.state === "EXECUTING" || existing.state === "AMBIGUOUS") {
        // Already dispatched earlier — MUST reconcile against Google Sheets even if expiresAt passed!
        const reconciled = await this.reconcileJournalRecord(existing);
        const signed = await this.saveSignedResultFromRecord(reconciled, cmd.commandId);
        if (reconciled.state === "SUCCEEDED" || reconciled.state === "FAILED") {
          await this.deps.queue.acknowledgeAndPruneTerminalEntry(entry.streamEntryId);
        }
        return signed;
      }
    }

    // 3. Command expiry check BEFORE starting any new mutation
    if (isWriteCommandExpired(cmd, now)) {
      const expiredRecord: JournalOperationRecord = {
        commandId: cmd.commandId,
        idempotencyKey: cmd.idempotencyKey,
        scopeKey: cmd.targetScope,
        operationType: cmd.operationType,
        actorUserId: cmd.actorUserId,
        payloadSha256: cmd.payloadSha256,
        state: "EXPIRED",
        expiresAt: cmd.expiresAt,
        dispatchedAt: null,
        updatedAt: nowIso,
        statusCode: 408,
        resultData: null,
        errorCode: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        errorMessage:
          "Write command expired before execution; stale attendance commands are never credited retroactively.",
      };
      this.deps.journal.upsert(expiredRecord);
      const signed = await this.saveSignedResultFromRecord(expiredRecord);
      await this.deps.queue.acknowledgeAndPruneTerminalEntry(entry.streamEntryId);
      return signed;
    }

    // 4. Scope quarantine check — block conflicting mutations when an unresolved AMBIGUOUS write exists
    const quarantined = this.deps.journal.isScopeQuarantined(cmd.targetScope);
    if (quarantined) {
      const blocked = createSignedWriteResult({
        commandId: cmd.commandId,
        idempotencyKey: cmd.idempotencyKey,
        namespace: this.deps.namespace,
        actorUserId: cmd.actorUserId,
        operationType: cmd.operationType,
        state: "FAILED",
        statusCode: 409,
        errorCode: API_ERROR_CODES.CONFLICT,
        errorMessage:
          "Write scope is quarantined due to a previous unresolved ambiguous write; controlled reconciliation is required before new mutations.",
        signingSecret: this.deps.signingSecret,
        nowMs: now,
      });
      await this.deps.queue.saveResult(blocked);
      await this.deps.queue.acknowledgeAndPruneTerminalEntry(entry.streamEntryId);
      return blocked;
    }

    // 5. Authoritative live RBAC revalidation at execution time (NEVER trust queued role claims)
    const isSystemRegistrationOp =
      cmd.operationType === "CREATE_REGISTRATION_REQUEST" ||
      cmd.operationType === "MARK_REGISTRATION_NOTIFIED";
    const actor = isSystemRegistrationOp
      ? ({
          internId: cmd.actorUserId,
          discordUserId: cmd.actorDiscordUserId ?? "",
          fullName: "System Onboarding",
          school: "",
          course: "",
          team: "",
          role: "ADMIN" as const,
          canEditAttendance: false,
          supervisorName: "",
          requiredMinutes: 0,
          startDate: "2026-12-14",
          status: "ACTIVE" as const,
          createdAt: nowIso,
          updatedAt: nowIso,
        } satisfies InternProfile)
      : await this.deps.users.findById(cmd.actorUserId);
    const allowedRoles = REQUIRED_ROLE_BY_OP[cmd.operationType];
    if (!actor || actor.status !== "ACTIVE" || !allowedRoles.includes(actor.role)) {
      const forbidden: JournalOperationRecord = {
        commandId: cmd.commandId,
        idempotencyKey: cmd.idempotencyKey,
        scopeKey: cmd.targetScope,
        operationType: cmd.operationType,
        actorUserId: cmd.actorUserId,
        payloadSha256: cmd.payloadSha256,
        state: "FAILED",
        expiresAt: cmd.expiresAt,
        dispatchedAt: null,
        updatedAt: nowIso,
        statusCode: 403,
        resultData: null,
        errorCode: API_ERROR_CODES.FORBIDDEN,
        errorMessage: "Actor is no longer active or authorized for this operation.",
      };
      this.deps.journal.upsert(forbidden);
      const signed = await this.saveSignedResultFromRecord(forbidden);
      await this.deps.queue.acknowledgeAndPruneTerminalEntry(entry.streamEntryId);
      return signed;
    }

    // Supervisor assignment revalidation for intern-scoped supervisor mutations
    if (
      actor.role === "SUPERVISOR" &&
      cmd.targetScope.startsWith("intern:")
    ) {
      const targetInternId = cmd.targetScope.slice("intern:".length);
      const targetIntern = await this.deps.users.findById(targetInternId);
      if (
        !targetIntern ||
        targetIntern.role !== "INTERN" ||
        targetIntern.supervisorId !== actor.internId
      ) {
        const revoked: JournalOperationRecord = {
          commandId: cmd.commandId,
          idempotencyKey: cmd.idempotencyKey,
          scopeKey: cmd.targetScope,
          operationType: cmd.operationType,
          actorUserId: cmd.actorUserId,
          payloadSha256: cmd.payloadSha256,
          state: "FAILED",
          expiresAt: cmd.expiresAt,
          dispatchedAt: null,
          updatedAt: nowIso,
          statusCode: 403,
          resultData: null,
          errorCode: API_ERROR_CODES.FORBIDDEN,
          errorMessage: "Supervisor assignment is no longer active for the target intern.",
        };
        this.deps.journal.upsert(revoked);
        const signed = await this.saveSignedResultFromRecord(revoked);
        await this.deps.queue.acknowledgeAndPruneTerminalEntry(entry.streamEntryId);
        return signed;
      }
    }

    // 6. Persist durable EXECUTING write-intent BEFORE dispatching to Google Sheets
    const executingRecord: JournalOperationRecord = {
      commandId: cmd.commandId,
      idempotencyKey: cmd.idempotencyKey,
      scopeKey: cmd.targetScope,
      operationType: cmd.operationType,
      actorUserId: cmd.actorUserId,
      payloadSha256: cmd.payloadSha256,
      state: "EXECUTING",
      expiresAt: cmd.expiresAt,
      dispatchedAt: nowIso,
      updatedAt: nowIso,
      statusCode: 202,
      resultData: null,
      errorCode: null,
      errorMessage: null,
    };
    this.deps.journal.upsert(executingRecord);

    // 7. Execute authoritative mutation against Google Sheets
    try {
      const execResult = await this.deps.executeMutation(cmd, actor);
      const succeeded: JournalOperationRecord = {
        ...executingRecord,
        state: "SUCCEEDED",
        statusCode: execResult.statusCode,
        resultData: execResult.resultData,
        updatedAt: new Date(this.nowMs()).toISOString(),
      };
      this.deps.journal.upsert(succeeded);
      const signed = await this.saveSignedResultFromRecord(succeeded);
      await this.deps.queue.acknowledgeAndPruneTerminalEntry(entry.streamEntryId);
      return signed;
    } catch (err) {
      if (isDefiniteDomainError(err)) {
        const failed: JournalOperationRecord = {
          ...executingRecord,
          state: "FAILED",
          statusCode: err.statusCode,
          errorCode: err.code,
          errorMessage: err.message,
          updatedAt: new Date(this.nowMs()).toISOString(),
        };
        this.deps.journal.upsert(failed);
        const signed = await this.saveSignedResultFromRecord(failed);
        await this.deps.queue.acknowledgeAndPruneTerminalEntry(entry.streamEntryId);
        return signed;
      }

      // Uncertain/ambiguous transport failure or timeout after dispatch:
      // Attempt deterministic readback reconciliation; if still unknown, quarantine scope!
      const reconciled = await this.reconcileJournalRecord(executingRecord);
      const signed = await this.saveSignedResultFromRecord(reconciled);
      if (reconciled.state === "SUCCEEDED" || reconciled.state === "FAILED") {
        await this.deps.queue.acknowledgeAndPruneTerminalEntry(entry.streamEntryId);
      }
      return signed;
    }
  }

  private async saveSignedResultFromRecord(
    record: JournalOperationRecord,
    overrideCommandId?: string,
  ): Promise<SignedWriteResultEnvelope> {
    const signed = createSignedWriteResult({
      commandId: overrideCommandId ?? record.commandId,
      idempotencyKey: record.idempotencyKey,
      namespace: this.deps.namespace,
      actorUserId: record.actorUserId,
      operationType: record.operationType,
      state: record.state,
      statusCode: record.statusCode,
      resultData: record.resultData,
      errorCode: record.errorCode,
      errorMessage: record.errorMessage,
      signingSecret: this.deps.signingSecret,
      nowMs: this.nowMs(),
    });
    try {
      await this.deps.queue.saveResult(signed);
    } catch {
      // If Redis is unreachable right after Google Sheets commit, the durable local
      // journal preserves the committed outcome for replay once Redis recovers.
    }
    return signed;
  }
}
