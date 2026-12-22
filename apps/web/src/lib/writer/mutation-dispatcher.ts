import {
  API_ERROR_CODES,
  type SignedWriteResultEnvelope,
  type WriteCommandOperationType,
  type WriteCommandState,
} from "@hiraiya/core";
import { createSignedWriteCommand } from "./command-signing";
import { SheetsDataError } from "@/lib/sheets/errors";
import type { UpstashWriteCommandQueue } from "./upstash-command-queue";

export interface SafeOperationStatusView {
  readonly commandId: string;
  readonly operationType: WriteCommandOperationType;
  readonly state: WriteCommandState;
  readonly statusCode: number;
  readonly resultData: Readonly<Record<string, unknown>> | null;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly updatedAt: string;
}

export type DispatchMutationResult =
  | {
      readonly outcome: "SUCCEEDED";
      readonly commandId: string;
      readonly statusCode: number;
      readonly data: Readonly<Record<string, unknown>> | null;
    }
  | {
      readonly outcome: "PENDING_OR_UNCERTAIN";
      readonly commandId: string;
      readonly statusCode: 202;
      readonly state: WriteCommandState;
      readonly statusUrl: string;
      readonly message: string;
    };

/**
 * Enforces strict actor ownership and confidentiality for operation-status lookups.
 * Returns `null` for BOTH nonexistent and foreign-owned command IDs so callers
 * return a uniform 404 without disclosing another user's operations or payloads.
 */
export async function lookupOwnedOperationStatus(params: {
  queue: UpstashWriteCommandQueue;
  commandId: string;
  actorUserId: string;
}): Promise<SafeOperationStatusView | null> {
  if (!/^CMD-[a-zA-Z0-9-]{8,64}$/.test(params.commandId)) {
    return null;
  }
  const result = await params.queue.getVerifiedResult(params.commandId);
  if (!result || result.actorUserId !== params.actorUserId) {
    return null;
  }
  return toSafeOperationStatusView(result);
}

export function toSafeOperationStatusView(
  result: SignedWriteResultEnvelope,
): SafeOperationStatusView {
  return {
    commandId: result.commandId,
    operationType: result.operationType,
    state: result.state,
    statusCode: result.statusCode,
    resultData: result.resultData ?? null,
    errorCode: result.errorCode ?? null,
    errorMessage: result.errorMessage ?? null,
    updatedAt: result.updatedAt,
  };
}

/**
 * Vercel-side authenticated mutation dispatcher for `WRITER_COORDINATION_MODE=upstash_pc_writer`.
 *
 * - Fails closed (`503`) if `distributedWritesEnabled` is false or the PC writer heartbeat is absent.
 * - Signs commands using dedicated `WRITE_COMMAND_SIGNING_SECRET` (never trusts queued roles).
 * - Polls for a bounded window; NEVER returns a fake success if the writer times out or crashes
 *   between heartbeat check and execution — instead returns explicit `202` pending/uncertain
 *   status with a safe owner-scoped status lookup URL.
 */
export class UpstashMutationDispatcher {
  private readonly queue: UpstashWriteCommandQueue;
  private readonly namespace: string;
  private readonly signingSecret: string;
  private readonly distributedWritesEnabled: boolean;
  private readonly pollIntervalMs: number;
  private readonly maxWaitMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly nowMs: () => number;

  constructor(options: {
    queue: UpstashWriteCommandQueue;
    namespace: string;
    signingSecret: string;
    distributedWritesEnabled: boolean;
    pollIntervalMs?: number;
    maxWaitMs?: number;
    sleep?: (ms: number) => Promise<void>;
    nowMs?: () => number;
  }) {
    this.queue = options.queue;
    this.namespace = options.namespace;
    this.signingSecret = options.signingSecret;
    this.distributedWritesEnabled = options.distributedWritesEnabled;
    this.pollIntervalMs = options.pollIntervalMs ?? 500;
    this.maxWaitMs = options.maxWaitMs ?? 8_000;
    this.sleep =
      options.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    this.nowMs = options.nowMs ?? (() => Date.now());
  }

  public async dispatchAndAwait(params: {
    idempotencyKey: string;
    operationType: WriteCommandOperationType;
    targetScope: string;
    actorUserId: string;
    actorDiscordUserId?: string | null;
    payload: Readonly<Record<string, unknown>>;
    ttlMs?: number;
  }): Promise<DispatchMutationResult> {
    if (!this.distributedWritesEnabled) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message:
          "Write operations are disabled in this read-only environment (DISTRIBUTED_WRITES_ENABLED=false).",
        statusCode: 503,
      });
    }

    const command = createSignedWriteCommand({
      idempotencyKey: params.idempotencyKey,
      namespace: this.namespace,
      operationType: params.operationType,
      targetScope: params.targetScope,
      actorUserId: params.actorUserId,
      actorDiscordUserId: params.actorDiscordUserId ?? null,
      payload: params.payload,
      signingSecret: this.signingSecret,
      nowMs: this.nowMs(),
      ttlMs: params.ttlMs,
    });

    await this.queue.enqueueCommand(command, this.nowMs());

    const deadlineMs = this.nowMs() + this.maxWaitMs;
    let lastState: WriteCommandState = "QUEUED";

    while (this.nowMs() <= deadlineMs) {
      const result = await this.queue.getVerifiedResult(command.commandId);
      if (result) {
        lastState = result.state;
        if (result.state === "SUCCEEDED") {
          return {
            outcome: "SUCCEEDED",
            commandId: command.commandId,
            statusCode: result.statusCode,
            data: result.resultData ?? null,
          };
        }
        if (result.state === "FAILED" || result.state === "EXPIRED") {
          throw new SheetsDataError({
            code: (result.errorCode as never) || API_ERROR_CODES.STORAGE_UNAVAILABLE,
            message:
              result.errorMessage ??
              "The write operation could not be completed by the authoritative writer.",
            statusCode: result.statusCode >= 400 ? result.statusCode : 500,
          });
        }
        if (result.state === "AMBIGUOUS") {
          return {
            outcome: "PENDING_OR_UNCERTAIN",
            commandId: command.commandId,
            statusCode: 202,
            state: "AMBIGUOUS",
            statusUrl: `/api/operations/${command.commandId}`,
            message:
              "Operation outcome is currently uncertain pending authoritative Google Sheets reconciliation. Do not submit a new duplicate request; check operation status or retry with the same idempotency key.",
          };
        }
      }

      if (this.nowMs() + this.pollIntervalMs > deadlineMs) {
        break;
      }
      await this.sleep(this.pollIntervalMs);
    }

    return {
      outcome: "PENDING_OR_UNCERTAIN",
      commandId: command.commandId,
      statusCode: 202,
      state: lastState,
      statusUrl: `/api/operations/${command.commandId}`,
      message:
        "Your request was accepted for authoritative processing and is still pending confirmation. Check operation status before retrying.",
    };
  }
}
