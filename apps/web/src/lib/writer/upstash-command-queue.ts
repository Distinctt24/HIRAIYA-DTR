import {
  API_ERROR_CODES,
  type SignedWriteCommandEnvelope,
  type SignedWriteResultEnvelope,
} from "@hiraiya/core";
import {
  createSignedWriteResult,
  verifySignedWriteCommand,
  verifySignedWriteResult,
} from "./command-signing";
import { SheetsDataError } from "@/lib/sheets/errors";
import type { UpstashCommandClient } from "@/lib/state/upstash-rest";

export const DEFAULT_WRITER_LEASE_TTL_MS = 180_000; // 3 minutes
export const DEFAULT_WRITER_LEASE_RENEW_INTERVAL_MS = 90_000; // 90s (~28.8K renewals/mo)
export const DEFAULT_WRITER_MAX_HEARTBEAT_AGE_MS = 120_000; // Reject stale heartbeats > 120s
export const DEFAULT_RESULT_TTL_SECONDS = 86_400; // 24h minimal retention
export const DEFAULT_MAX_STREAM_LENGTH = 200; // Hard backpressure ceiling (never silent eviction!)
export const DEFAULT_MONTHLY_COMMAND_BUDGET = 450_000; // 90% soft ceiling of 500K Upstash Free Tier

/**
 * Atomic Lua script to renew the combined writer lease + heartbeat key ONLY if
 * owned by `ARGV[1]`, updating its timestamp and TTL in a single round-trip.
 * Counts as 3 Upstash commands (`EVAL` + `GET` + `SET`).
 */
const RENEW_WRITER_LEASE_LUA = `
local current = redis.call("GET", KEYS[1])
if not current then
  return 0
end
if string.find(current, ARGV[1], 1, true) then
  redis.call("SET", KEYS[1], ARGV[2], "PX", ARGV[3])
  return 1
end
return 0
`;

/**
 * Atomic Lua script for bounded-capacity stream admission + initial QUEUED result
 * persistence + XADD enqueue. Prevents concurrent requests from overshooting
 * `maxStreamLength` and avoids silent MAXLEN eviction of unresolved entries.
 * Counts as 4 Upstash command units (`EVAL` + `XLEN` + `SET` + `XADD`).
 */
const ENQUEUE_WITH_BACKPRESSURE_LUA = `
local len = redis.call("XLEN", KEYS[1])
if len >= tonumber(ARGV[1]) then
  return {"FULL", tostring(len)}
end
redis.call("SET", KEYS[2], ARGV[2], "EX", tonumber(ARGV[3]))
local entryId = redis.call("XADD", KEYS[1], "*", "envelope", ARGV[4])
return {"OK", entryId}
`;

/**
 * Atomic Lua script to release the writer lease ONLY if owned by `ARGV[1]`.
 */
const RELEASE_WRITER_LEASE_LUA = `
local current = redis.call("GET", KEYS[1])
if current and string.find(current, ARGV[1], 1, true) then
  return redis.call("DEL", KEYS[1])
end
return 0
`;

export interface CommandBudgetSnapshot {
  readonly consumed: number;
  readonly limit: number;
  readonly utilizationRatio: number;
  readonly backoffActive: boolean;
  readonly exhausted: boolean;
}

/**
 * Tracks estimated Upstash Redis command usage (accounting for Lua EVAL overhead
 * of 1 + internal commands) so the PC writer automatically backs off polling and
 * fails closed before breaching the 500K/month Free Tier ceiling.
 */
export class UpstashCommandBudgetTracker {
  private consumed = 0;
  private readonly limit: number;
  private readonly backoffThresholdRatio: number;
  private readonly hardStopRatio: number;

  constructor(options?: {
    limit?: number;
    backoffThresholdRatio?: number;
    hardStopRatio?: number;
  }) {
    this.limit = options?.limit ?? DEFAULT_MONTHLY_COMMAND_BUDGET;
    this.backoffThresholdRatio = options?.backoffThresholdRatio ?? 0.75;
    this.hardStopRatio = options?.hardStopRatio ?? 0.95;
  }

  public record(commandUnits: number): void {
    this.consumed += Math.max(0, Math.floor(commandUnits));
  }

  public snapshot(): CommandBudgetSnapshot {
    const ratio = this.limit > 0 ? this.consumed / this.limit : 1;
    return {
      consumed: this.consumed,
      limit: this.limit,
      utilizationRatio: ratio,
      backoffActive: ratio >= this.backoffThresholdRatio,
      exhausted: ratio >= this.hardStopRatio,
    };
  }

  public assertWithinBudget(requestedUnits = 1): void {
    const snap = this.snapshot();
    if (snap.exhausted || this.consumed + requestedUnits > this.limit) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message:
          "Command transport budget ceiling reached; write coordination failed closed to protect free-tier quota.",
        statusCode: 503,
      });
    }
  }
}

export interface ClaimedStreamEntry {
  readonly streamEntryId: string;
  readonly envelope: SignedWriteCommandEnvelope;
}

export interface AdaptivePollOptions {
  readonly nowMs?: number;
  readonly lastCommandAtMs?: number | null;
  readonly budgetBackoffActive?: boolean;
}

/**
 * Computes bounded adaptive poll intervals for REST-based XREADGROUP supporting
 * 24/7 flexible remote shifts (including overnight shifts starting at any hour):
 * - Active burst (within 60s of last command): 2s
 * - Work hours (Mon–Fri 07:00–20:00 Asia/Manila): 10s
 * - Off-hours / overnight / weekends: 30s (safely within the 90s bounded
 *   attendance command TTL so legitimate overnight shifts are never rejected!)
 * - Budget backoff (>75% monthly budget): 120s
 */
export function computeAdaptivePollDelayMs(options: AdaptivePollOptions = {}): number {
  if (options.budgetBackoffActive) {
    return 120_000;
  }
  const nowMs = options.nowMs ?? Date.now();
  if (
    typeof options.lastCommandAtMs === "number" &&
    nowMs - options.lastCommandAtMs <= 60_000
  ) {
    return 2_000;
  }

  // Convert UTC ms to Asia/Manila (UTC+8) deterministically without host TZ dependence
  const manilaMs = nowMs + 8 * 60 * 60 * 1000;
  const manilaDate = new Date(manilaMs);
  const dayOfWeek = manilaDate.getUTCDay(); // 0=Sun, 1=Mon..5=Fri, 6=Sat
  const hour = manilaDate.getUTCHours();
  const isWorkday = dayOfWeek >= 1 && dayOfWeek <= 5;
  const isWorkHour = hour >= 7 && hour < 20;

  return isWorkday && isWorkHour ? 10_000 : 30_000;
}

export interface WriterLeaseState {
  readonly ownerId: string;
  readonly updatedAt: string;
  readonly mode: "pc_writer";
  readonly pollIntervalMs: number;
  readonly ready: boolean;
}

/**
 * Upstash Redis Streams command transport with combined writer lease/heartbeat,
 * HMAC-signed command/result verification, explicit backpressure (XLEN ceiling),
 * terminal-only XACK+XDEL pruning (never silent MAXLEN eviction), and budget enforcement.
 *
 * Redis is strictly a transport & coordination layer — never an authoritative database.
 */
export class UpstashWriteCommandQueue {
  private readonly client: UpstashCommandClient;
  private readonly namespace: string;
  private readonly signingSecret: string;
  private readonly consumerGroup: string;
  private readonly leaseTtlMs: number;
  private readonly maxHeartbeatAgeMs: number;
  private readonly resultTtlSeconds: number;
  private readonly maxStreamLength: number;
  public readonly budget: UpstashCommandBudgetTracker;

  constructor(options: {
    client: UpstashCommandClient;
    namespace: string;
    signingSecret: string;
    consumerGroup?: string;
    leaseTtlMs?: number;
    maxHeartbeatAgeMs?: number;
    resultTtlSeconds?: number;
    maxStreamLength?: number;
    budget?: UpstashCommandBudgetTracker;
  }) {
    if (options.signingSecret.length < 32) {
      throw new Error("WRITE_COMMAND_SIGNING_SECRET must be at least 32 characters.");
    }
    this.client = options.client;
    this.namespace = options.namespace;
    this.signingSecret = options.signingSecret;
    this.consumerGroup = options.consumerGroup ?? "hiraiya-pc-writer";
    this.leaseTtlMs = options.leaseTtlMs ?? DEFAULT_WRITER_LEASE_TTL_MS;
    this.maxHeartbeatAgeMs = options.maxHeartbeatAgeMs ?? DEFAULT_WRITER_MAX_HEARTBEAT_AGE_MS;
    this.resultTtlSeconds = options.resultTtlSeconds ?? DEFAULT_RESULT_TTL_SECONDS;
    this.maxStreamLength = options.maxStreamLength ?? DEFAULT_MAX_STREAM_LENGTH;
    this.budget = options.budget ?? new UpstashCommandBudgetTracker();
  }

  public get streamKey(): string {
    return `${this.namespace}:write:stream`;
  }

  public get leaseKey(): string {
    return `${this.namespace}:writer:lease`;
  }

  public resultKey(commandId: string): string {
    return `${this.namespace}:write:result:${commandId}`;
  }

  public async ensureConsumerGroup(): Promise<void> {
    this.budget.assertWithinBudget(1);
    try {
      await this.client.execute([
        "XGROUP",
        "CREATE",
        this.streamKey,
        this.consumerGroup,
        "0",
        "MKSTREAM",
      ]);
      this.budget.record(1);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes("BUSYGROUP")) {
        throw err;
      }
      this.budget.record(1);
    }
  }

  /**
   * Acquires the combined writer lease + heartbeat exclusively (`SET NX PX`).
   * Returns `true` only if no other active writer holds the lease.
   */
  public async acquireWriterLease(
    ownerId: string,
    nowMs = Date.now(),
    options?: { pollIntervalMs?: number; ready?: boolean },
  ): Promise<boolean> {
    this.budget.assertWithinBudget(1);
    const value: WriterLeaseState = {
      ownerId,
      updatedAt: new Date(nowMs).toISOString(),
      mode: "pc_writer",
      pollIntervalMs: options?.pollIntervalMs ?? 10_000,
      ready: options?.ready ?? true,
    };
    const res = await this.client.execute([
      "SET",
      this.leaseKey,
      JSON.stringify(value),
      "NX",
      "PX",
      this.leaseTtlMs,
    ]);
    this.budget.record(1);
    return res === "OK";
  }

  /**
   * Renews the combined writer lease + heartbeat atomically ONLY if still owned by `ownerId`.
   */
  public async renewWriterLease(
    ownerId: string,
    nowMs = Date.now(),
    options?: { pollIntervalMs?: number; ready?: boolean },
  ): Promise<boolean> {
    this.budget.assertWithinBudget(3);
    const value: WriterLeaseState = {
      ownerId,
      updatedAt: new Date(nowMs).toISOString(),
      mode: "pc_writer",
      pollIntervalMs: options?.pollIntervalMs ?? 10_000,
      ready: options?.ready ?? true,
    };
    const res = await this.client.execute([
      "EVAL",
      RENEW_WRITER_LEASE_LUA,
      1,
      this.leaseKey,
      `"ownerId":"${ownerId}"`,
      JSON.stringify(value),
      this.leaseTtlMs,
    ]);
    this.budget.record(3);
    return res === 1 || res === "1";
  }

  public async releaseWriterLease(ownerId: string): Promise<void> {
    try {
      await this.client.execute([
        "EVAL",
        RELEASE_WRITER_LEASE_LUA,
        1,
        this.leaseKey,
        `"ownerId":"${ownerId}"`,
      ]);
      this.budget.record(3);
    } catch {
      // Best-effort lease release on shutdown; TTL handles expiry.
    }
  }

  /**
   * Checks whether an active PC writer lease/heartbeat is currently present.
   * Note: Heartbeat freshness is a fast-fail optimization, NOT proof that the
   * worker will remain online through execution.
   */
  public async getActiveWriterLease(): Promise<WriterLeaseState | null> {
    this.budget.assertWithinBudget(1);
    const raw = await this.client.execute(["GET", this.leaseKey]);
    this.budget.record(1);
    if (typeof raw !== "string" || !raw) return null;
    try {
      const parsed = JSON.parse(raw) as WriterLeaseState;
      if (typeof parsed.ownerId === "string" && typeof parsed.updatedAt === "string") {
        return parsed;
      }
      return null;
    } catch {
      return null;
    }
  }

  /**
   * Enqueues a signed write command from Vercel (or bot) to Upstash Redis Streams.
   * Fails closed if the signature is invalid, budget is exhausted, or no active
   * writer heartbeat is present.
   */
  public async enqueueCommand(
    envelope: SignedWriteCommandEnvelope,
    nowMs = Date.now(),
  ): Promise<{ streamEntryId: string; initialResult: SignedWriteResultEnvelope }> {
    const sigCheck = verifySignedWriteCommand(envelope, {
      signingSecret: this.signingSecret,
      expectedNamespace: this.namespace,
    });
    if (!sigCheck.valid) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.UNAUTHORIZED,
        message: `Refused to enqueue invalid write command: ${sigCheck.reason}`,
        statusCode: 401,
      });
    }

    const lease = await this.getActiveWriterLease();
    if (!lease || !lease.ready) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message:
          "The authoritative attendance writer is currently offline or not ready. Read-only dashboards and DTR viewing remain available; please try again when the writer is online.",
        statusCode: 503,
      });
    }

    const heartbeatUpdatedMs = Date.parse(lease.updatedAt);
    if (!Number.isFinite(heartbeatUpdatedMs) || nowMs - heartbeatUpdatedMs > this.maxHeartbeatAgeMs) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message:
          "The authoritative writer heartbeat is stale; refusing to queue commands that may expire before processing.",
        statusCode: 503,
      });
    }

    // Refuse commands whose execution deadline cannot reasonably be met under the writer's
    // current advertised poll interval (e.g., 30s attendance command during 60s off-hours polling).
    const expiresMs = Date.parse(envelope.expiresAt);
    const remainingBudgetMs = expiresMs - nowMs;
    const minRequiredWindowMs = lease.pollIntervalMs + 5_000;
    if (!Number.isFinite(expiresMs) || remainingBudgetMs <= minRequiredWindowMs) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message:
          "The authoritative writer is currently in low-frequency polling or outside its execution window for this command deadline. Please try again during active hours or when the writer is active.",
        statusCode: 503,
      });
    }

    const initialResult = createSignedWriteResult({
      commandId: envelope.commandId,
      idempotencyKey: envelope.idempotencyKey,
      namespace: this.namespace,
      actorUserId: envelope.actorUserId,
      operationType: envelope.operationType,
      state: "QUEUED",
      statusCode: 202,
      signingSecret: this.signingSecret,
      nowMs,
    });

    // Atomic capacity admission (XLEN < maxStreamLength) + initial QUEUED result + XADD
    // in one Lua script so concurrent requests cannot overshoot queue capacity and
    // unresolved entries are never silently evicted by MAXLEN trimming.
    this.budget.assertWithinBudget(4);
    const enqueueReply = await this.client.execute([
      "EVAL",
      ENQUEUE_WITH_BACKPRESSURE_LUA,
      2,
      this.streamKey,
      this.resultKey(envelope.commandId),
      this.maxStreamLength,
      JSON.stringify(initialResult),
      this.resultTtlSeconds,
      JSON.stringify(envelope),
    ]);
    this.budget.record(4);

    if (Array.isArray(enqueueReply) && enqueueReply[0] === "FULL") {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message:
          "Write command queue has reached its safe capacity limit; refusing new commands to protect unresolved operations.",
        statusCode: 503,
      });
    }

    const streamEntryId =
      Array.isArray(enqueueReply) && enqueueReply[0] === "OK" && typeof enqueueReply[1] === "string"
        ? enqueueReply[1]
        : null;

    if (!streamEntryId) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message: "Failed to persist write command into command stream.",
        statusCode: 503,
      });
    }

    return { streamEntryId, initialResult };
  }

  public async claimNewCommands(
    consumerName: string,
    count = 5,
  ): Promise<ClaimedStreamEntry[]> {
    this.budget.assertWithinBudget(1);
    const raw = await this.client.execute([
      "XREADGROUP",
      "GROUP",
      this.consumerGroup,
      consumerName,
      "COUNT",
      count,
      "STREAMS",
      this.streamKey,
      ">",
    ]);
    this.budget.record(1);
    return parseXReadGroupResponse(raw);
  }

  public async reclaimPendingCommands(
    consumerName: string,
    minIdleMs = 30_000,
    count = 10,
  ): Promise<ClaimedStreamEntry[]> {
    this.budget.assertWithinBudget(1);
    const raw = await this.client.execute([
      "XAUTOCLAIM",
      this.streamKey,
      this.consumerGroup,
      consumerName,
      minIdleMs,
      "0-0",
      "COUNT",
      count,
    ]);
    this.budget.record(1);
    return parseXAutoClaimResponse(raw);
  }

  public async acknowledgeCommand(streamEntryId: string): Promise<void> {
    this.budget.assertWithinBudget(1);
    await this.client.execute(["XACK", this.streamKey, this.consumerGroup, streamEntryId]);
    this.budget.record(1);
  }

  /**
   * Acknowledges and deletes a stream entry ONLY after it has reached a terminal,
   * durably resolved state (`SUCCEEDED`, `FAILED`, `EXPIRED`). Never called for
   * unacknowledged, executing, or `AMBIGUOUS` entries.
   */
  public async acknowledgeAndPruneTerminalEntry(streamEntryId: string): Promise<void> {
    await this.acknowledgeCommand(streamEntryId);
    try {
      this.budget.assertWithinBudget(1);
      await this.client.execute(["XDEL", this.streamKey, streamEntryId]);
      this.budget.record(1);
    } catch {
      // Best-effort post-XACK cleanup; entry is already safely acknowledged.
    }
  }

  public async saveResult(result: SignedWriteResultEnvelope): Promise<void> {
    this.budget.assertWithinBudget(1);
    await this.client.execute([
      "SET",
      this.resultKey(result.commandId),
      JSON.stringify(result),
      "EX",
      this.resultTtlSeconds,
    ]);
    this.budget.record(1);
  }

  /**
   * Retrieves and cryptographically verifies a command result envelope.
   * Rejects tampered or cross-namespace result entries.
   */
  public async getVerifiedResult(commandId: string): Promise<SignedWriteResultEnvelope | null> {
    this.budget.assertWithinBudget(1);
    const raw = await this.client.execute(["GET", this.resultKey(commandId)]);
    this.budget.record(1);
    if (typeof raw !== "string" || !raw) return null;
    try {
      const parsed = JSON.parse(raw) as SignedWriteResultEnvelope;
      const check = verifySignedWriteResult(parsed, {
        signingSecret: this.signingSecret,
        expectedNamespace: this.namespace,
      });
      if (!check.valid) return null;
      return parsed;
    } catch {
      return null;
    }
  }
}

function extractEntries(rawEntries: unknown): ClaimedStreamEntry[] {
  if (!Array.isArray(rawEntries)) return [];
  const results: ClaimedStreamEntry[] = [];
  for (const item of rawEntries) {
    if (!Array.isArray(item) || item.length < 2) continue;
    const entryId = String(item[0]);
    const fields = item[1];
    let envelopeJson: string | null = null;
    if (Array.isArray(fields)) {
      for (let i = 0; i < fields.length - 1; i += 2) {
        if (fields[i] === "envelope" && typeof fields[i + 1] === "string") {
          envelopeJson = fields[i + 1] as string;
          break;
        }
      }
    } else if (fields && typeof fields === "object" && "envelope" in fields) {
      envelopeJson = String((fields as Record<string, unknown>).envelope);
    }
    if (!envelopeJson) continue;
    try {
      const parsed = JSON.parse(envelopeJson) as SignedWriteCommandEnvelope;
      results.push({ streamEntryId: entryId, envelope: parsed });
    } catch {
      // Malformed stream entry ignored safely
    }
  }
  return results;
}

function parseXReadGroupResponse(raw: unknown): ClaimedStreamEntry[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const firstStream = raw[0];
  if (!Array.isArray(firstStream) || firstStream.length < 2) return [];
  return extractEntries(firstStream[1]);
}

function parseXAutoClaimResponse(raw: unknown): ClaimedStreamEntry[] {
  // XAUTOCLAIM returns [nextStartId, [entries...], deletedIds]
  if (!Array.isArray(raw) || raw.length < 2) return [];
  return extractEntries(raw[1]);
}
