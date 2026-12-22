import type { WriteCommandOperationType, WriteCommandState } from "@hiraiya/core";

export interface PendingOperationEnvelope {
  readonly outcome: "PENDING_OR_UNCERTAIN";
  readonly commandId: string;
  readonly state: WriteCommandState;
  readonly statusUrl: string;
  readonly message: string;
}

export interface ClientOperationStatus {
  readonly commandId: string;
  readonly operationType: WriteCommandOperationType;
  readonly state: WriteCommandState;
  readonly statusCode: number;
  readonly resultData: Readonly<Record<string, unknown>> | null;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly updatedAt: string;
}

/**
 * Extracts a structured `PENDING_OR_UNCERTAIN` payload from an HTTP 202 response
 * so web clients NEVER misclassify an unconfirmed queued/ambiguous mutation as
 * a persisted success.
 */
export function parsePendingOperationResponse(
  status: number,
  body: unknown,
): PendingOperationEnvelope | null {
  if (status !== 202 || !body || typeof body !== "object") return null;
  const envelope = body as { ok?: unknown; data?: unknown };
  if (envelope.ok !== true || !envelope.data || typeof envelope.data !== "object") {
    return null;
  }
  const data = envelope.data as Record<string, unknown>;
  if (
    data.outcome === "PENDING_OR_UNCERTAIN" &&
    typeof data.commandId === "string" &&
    typeof data.state === "string" &&
    typeof data.statusUrl === "string"
  ) {
    return {
      outcome: "PENDING_OR_UNCERTAIN",
      commandId: data.commandId,
      state: data.state as WriteCommandState,
      statusUrl: data.statusUrl,
      message:
        typeof data.message === "string"
          ? data.message
          : "Operation is pending authoritative confirmation. Check operation status before retrying.",
    };
  }
  return null;
}

/**
 * Polls the authenticated, owner-scoped `/api/operations/[commandId]` endpoint.
 */
export async function fetchOperationStatus(
  commandId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ClientOperationStatus | null> {
  if (!/^CMD-[a-zA-Z0-9-]{8,64}$/.test(commandId)) return null;
  const res = await fetchImpl(`/api/operations/${encodeURIComponent(commandId)}`, {
    method: "GET",
    credentials: "same-origin",
    headers: { accept: "application/json" },
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { ok?: unknown; data?: ClientOperationStatus };
  if (json?.ok !== true || !json.data) return null;
  return json.data;
}
