export const WRITE_COMMAND_PROTOCOL_VERSION = "v1" as const;

export type WriteCommandOperationType =
  | "TIME_IN"
  | "TIME_OUT"
  | "SHIFT_BREAK_OUT"
  | "SHIFT_LUNCH_BREAK_OUT"
  | "SHIFT_BREAK_1_OUT"
  | "SHIFT_BREAK_2_OUT"
  | "SHIFT_BREAK_IN"
  | "SHIFT_PAUSE"
  | "SHIFT_RESUME"
  | "SUBMIT_CORRECTION"
  | "REVIEW_CORRECTION"
  | "SUPERVISOR_ADD_SESSION"
  | "SUPERVISOR_EDIT_SESSION"
  | "ADMIN_CREATE_USER"
  | "ADMIN_UPDATE_USER"
  | "ADMIN_UPDATE_HOLIDAYS"
  | "CREATE_REGISTRATION_REQUEST"
  | "REVIEW_REGISTRATION_REQUEST"
  | "MARK_REGISTRATION_NOTIFIED"
  | "ACTIVATE_APPROVED_INTERN";

export type WriteCommandState =
  | "QUEUED"
  | "CLAIMED"
  | "EXECUTING"
  | "SUCCEEDED"
  | "FAILED"
  | "EXPIRED"
  | "AMBIGUOUS";

export interface UnsignedWriteCommandEnvelope {
  readonly version: typeof WRITE_COMMAND_PROTOCOL_VERSION;
  readonly commandId: string;
  readonly idempotencyKey: string;
  readonly namespace: string;
  readonly operationType: WriteCommandOperationType;
  readonly targetScope: string;
  readonly actorUserId: string;
  readonly actorDiscordUserId?: string | null;
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly payloadSha256: string;
}

export interface SignedWriteCommandEnvelope extends UnsignedWriteCommandEnvelope {
  readonly signature: string;
}

export interface UnsignedWriteResultEnvelope {
  readonly version: typeof WRITE_COMMAND_PROTOCOL_VERSION;
  readonly commandId: string;
  readonly idempotencyKey: string;
  readonly namespace: string;
  readonly actorUserId: string;
  readonly operationType: WriteCommandOperationType;
  readonly state: WriteCommandState;
  readonly statusCode: number;
  readonly resultData?: Readonly<Record<string, unknown>> | null;
  readonly errorCode?: string | null;
  readonly errorMessage?: string | null;
  readonly updatedAt: string;
}

export interface SignedWriteResultEnvelope extends UnsignedWriteResultEnvelope {
  readonly signature: string;
}

/**
 * Pure, browser-safe canonical JSON serialization with sorted keys.
 */
export function canonicalizeJsonValue(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJsonValue(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((k) => record[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJsonValue(record[k])}`).join(",")}}`;
}

export function buildWriteCommandSigningString(cmd: UnsignedWriteCommandEnvelope): string {
  return [
    cmd.version,
    "CMD",
    cmd.namespace,
    cmd.commandId,
    cmd.idempotencyKey,
    cmd.operationType,
    cmd.targetScope,
    cmd.actorUserId,
    cmd.actorDiscordUserId ?? "",
    cmd.issuedAt,
    cmd.expiresAt,
    cmd.payloadSha256,
  ].join("\n");
}

export function buildWriteResultSigningString(
  res: UnsignedWriteResultEnvelope,
  resultDataSha256: string,
): string {
  return [
    res.version,
    "RES",
    res.namespace,
    res.commandId,
    res.idempotencyKey,
    res.actorUserId,
    res.operationType,
    res.state,
    String(res.statusCode),
    resultDataSha256,
    res.errorCode ?? "",
    res.errorMessage ?? "",
    res.updatedAt,
  ].join("\n");
}

export function isWriteCommandExpired(
  envelope: Pick<UnsignedWriteCommandEnvelope, "expiresAt">,
  nowMs = Date.now(),
): boolean {
  const expiresMs = Date.parse(envelope.expiresAt);
  if (!Number.isFinite(expiresMs)) return true;
  return nowMs > expiresMs;
}
