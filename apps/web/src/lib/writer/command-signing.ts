import crypto from "node:crypto";
import {
  WRITE_COMMAND_PROTOCOL_VERSION,
  buildWriteCommandSigningString,
  buildWriteResultSigningString,
  canonicalizeJsonValue,
  type SignedWriteCommandEnvelope,
  type SignedWriteResultEnvelope,
  type UnsignedWriteCommandEnvelope,
  type UnsignedWriteResultEnvelope,
  type WriteCommandOperationType,
  type WriteCommandState,
} from "@hiraiya/core";

export function computeCanonicalPayloadSha256(
  payload: Readonly<Record<string, unknown>>,
): string {
  return crypto.createHash("sha256").update(canonicalizeJsonValue(payload), "utf8").digest("hex");
}

function hmacSha256Hex(secret: string, input: string): string {
  return crypto.createHmac("sha256", secret).update(input, "utf8").digest("hex");
}

function timingSafeHexEqual(a: string, b: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(a) || !/^[a-f0-9]{64}$/i.test(b)) {
    return false;
  }
  const bufA = Buffer.from(a.toLowerCase(), "hex");
  const bufB = Buffer.from(b.toLowerCase(), "hex");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Bounded execution deadlines for already-authenticated, signed, and durably
 * accepted write commands. Distinct from request authentication freshness
 * (HMAC 5-minute replay window + single-use nonce).
 * - Attendance commands (`TIME_IN`, `TIME_OUT`): 90s bounded deadline so a
 *   20–30 intern simultaneous burst + transient Google Sheets 429 backoff
 *   completes reliably while preserving the intern's original `issuedAt`
 *   timestamp and still failing closed if the PC writer stalls or goes offline.
 * - Corrections / Supervisor / Admin mutations: 180s bounded deadline.
 */
export const DEFAULT_ATTENDANCE_COMMAND_TTL_MS = 90_000;
export const DEFAULT_WORKFLOW_COMMAND_TTL_MS = 180_000;

export function createSignedWriteCommand(params: {
  commandId?: string;
  idempotencyKey: string;
  namespace: string;
  operationType: WriteCommandOperationType;
  targetScope: string;
  actorUserId: string;
  actorDiscordUserId?: string | null;
  payload: Readonly<Record<string, unknown>>;
  signingSecret: string;
  nowMs?: number;
  ttlMs?: number;
}): SignedWriteCommandEnvelope {
  if (params.signingSecret.length < 32) {
    throw new Error("WRITE_COMMAND_SIGNING_SECRET must be at least 32 characters.");
  }
  const nowMs = params.nowMs ?? Date.now();
  const isAttendanceEvent =
    params.operationType === "TIME_IN" ||
    params.operationType === "TIME_OUT" ||
    params.operationType === "SHIFT_BREAK_OUT" ||
    params.operationType === "SHIFT_BREAK_IN" ||
    params.operationType === "SHIFT_PAUSE" ||
    params.operationType === "SHIFT_RESUME";
  const defaultTtlMs = isAttendanceEvent
    ? DEFAULT_ATTENDANCE_COMMAND_TTL_MS
    : DEFAULT_WORKFLOW_COMMAND_TTL_MS;
  const ttlMs = params.ttlMs ?? defaultTtlMs;
  const issuedAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + ttlMs).toISOString();
  const payloadSha256 = computeCanonicalPayloadSha256(params.payload);

  const unsigned: UnsignedWriteCommandEnvelope = {
    version: WRITE_COMMAND_PROTOCOL_VERSION,
    commandId: params.commandId ?? `CMD-${crypto.randomUUID()}`,
    idempotencyKey: params.idempotencyKey,
    namespace: params.namespace,
    operationType: params.operationType,
    targetScope: params.targetScope,
    actorUserId: params.actorUserId,
    actorDiscordUserId: params.actorDiscordUserId ?? null,
    issuedAt,
    expiresAt,
    payload: params.payload,
    payloadSha256,
  };

  return {
    ...unsigned,
    signature: hmacSha256Hex(params.signingSecret, buildWriteCommandSigningString(unsigned)),
  };
}

export function verifySignedWriteCommand(
  envelope: SignedWriteCommandEnvelope,
  params: { signingSecret: string; expectedNamespace: string },
): { valid: true } | { valid: false; reason: string } {
  if (envelope.version !== WRITE_COMMAND_PROTOCOL_VERSION) {
    return { valid: false, reason: "Unsupported command protocol version." };
  }
  if (envelope.namespace !== params.expectedNamespace) {
    return { valid: false, reason: "Command namespace mismatch." };
  }
  const recomputedHash = computeCanonicalPayloadSha256(envelope.payload);
  if (recomputedHash !== envelope.payloadSha256) {
    return { valid: false, reason: "Command payload hash mismatch." };
  }
  const expectedSig = hmacSha256Hex(
    params.signingSecret,
    buildWriteCommandSigningString(envelope),
  );
  if (!timingSafeHexEqual(expectedSig, envelope.signature)) {
    return { valid: false, reason: "Invalid command HMAC signature." };
  }
  return { valid: true };
}

export function createSignedWriteResult(params: {
  commandId: string;
  idempotencyKey: string;
  namespace: string;
  actorUserId: string;
  operationType: WriteCommandOperationType;
  state: WriteCommandState;
  statusCode: number;
  resultData?: Readonly<Record<string, unknown>> | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  signingSecret: string;
  nowMs?: number;
}): SignedWriteResultEnvelope {
  const unsigned: UnsignedWriteResultEnvelope = {
    version: WRITE_COMMAND_PROTOCOL_VERSION,
    commandId: params.commandId,
    idempotencyKey: params.idempotencyKey,
    namespace: params.namespace,
    actorUserId: params.actorUserId,
    operationType: params.operationType,
    state: params.state,
    statusCode: params.statusCode,
    resultData: params.resultData ?? null,
    errorCode: params.errorCode ?? null,
    errorMessage: params.errorMessage ?? null,
    updatedAt: new Date(params.nowMs ?? Date.now()).toISOString(),
  };

  const resultDataSha256 = computeCanonicalPayloadSha256(
    (unsigned.resultData ?? {}) as Readonly<Record<string, unknown>>,
  );

  return {
    ...unsigned,
    signature: hmacSha256Hex(
      params.signingSecret,
      buildWriteResultSigningString(unsigned, resultDataSha256),
    ),
  };
}

export function verifySignedWriteResult(
  envelope: SignedWriteResultEnvelope,
  params: { signingSecret: string; expectedNamespace: string },
): { valid: true } | { valid: false; reason: string } {
  if (envelope.version !== WRITE_COMMAND_PROTOCOL_VERSION) {
    return { valid: false, reason: "Unsupported result protocol version." };
  }
  if (envelope.namespace !== params.expectedNamespace) {
    return { valid: false, reason: "Result namespace mismatch." };
  }
  const resultDataSha256 = computeCanonicalPayloadSha256(
    (envelope.resultData ?? {}) as Readonly<Record<string, unknown>>,
  );
  const expectedSig = hmacSha256Hex(
    params.signingSecret,
    buildWriteResultSigningString(envelope, resultDataSha256),
  );
  if (!timingSafeHexEqual(expectedSig, envelope.signature)) {
    return { valid: false, reason: "Invalid result HMAC signature." };
  }
  return { valid: true };
}
