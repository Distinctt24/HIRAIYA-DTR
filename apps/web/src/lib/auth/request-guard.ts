import { NextResponse } from "next/server";
import type { z } from "zod";
import { API_ERROR_CODES } from "@hiraiya/core";
import { SheetsDataError, redactSensitiveText } from "@/lib/sheets/errors";

export const DEFAULT_MAX_BODY_BYTES = 16 * 1024; // 16 KiB

/**
 * Streaming byte-counting body reader that enforces a strict byte cap BEFORE
 * JSON parsing — even when Content-Length is missing, chunked, or spoofed.
 * Protects against oversized-body memory exhaustion (including Zod DoS defense-in-depth).
 */
export async function readBoundedRawBody(
  request: Request,
  maxBytes = DEFAULT_MAX_BODY_BYTES,
): Promise<string> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.VALIDATION_ERROR,
        message: `Request body exceeds maximum allowed size of ${maxBytes} bytes.`,
        statusCode: 413,
      });
    }
  }

  if (!request.body) {
    return "";
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new SheetsDataError({
            code: API_ERROR_CODES.VALIDATION_ERROR,
            message: `Request body exceeds maximum allowed size of ${maxBytes} bytes.`,
            statusCode: 413,
          });
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(combined);
}

export function parseBoundedJson<T extends z.ZodTypeAny>(
  rawBody: string,
  schema: T,
): z.infer<T> {
  let parsedJson: unknown;
  try {
    parsedJson = rawBody.trim() === "" ? {} : JSON.parse(rawBody);
  } catch {
    throw new SheetsDataError({
      code: API_ERROR_CODES.VALIDATION_ERROR,
      message: "Malformed JSON request body.",
      statusCode: 400,
    });
  }

  const result = schema.safeParse(parsedJson);
  if (!result.success) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.VALIDATION_ERROR,
      message: "Request validation failed.",
      statusCode: 400,
      details: {
        issues: result.error.issues.slice(0, 10).map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
    });
  }

  return result.data;
}

export function getCookieFromRequest(request: Request, cookieName: string): string | undefined {
  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const name = part.slice(0, eq).trim();
    if (name === cookieName) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return undefined;
}

export function jsonSuccess<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(
    {
      ok: true,
      data,
      meta: { serverTime: new Date().toISOString() },
    },
    {
      status,
      headers: {
        "Cache-Control": "no-store, private",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}

export function jsonError(err: unknown): NextResponse {
  if (err instanceof SheetsDataError) {
    const headers: Record<string, string> = {
      "Cache-Control": "no-store, private",
      "X-Content-Type-Options": "nosniff",
    };
    if (err.statusCode === 429 && typeof err.details?.retryAfterSeconds === "number") {
      headers["Retry-After"] = String(err.details.retryAfterSeconds);
    }
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: err.code,
          message: redactSensitiveText(err.message),
          ...(err.details ? { details: err.details } : {}),
        },
      },
      { status: err.statusCode, headers },
    );
  }

  return NextResponse.json(
    {
      ok: false,
      error: {
        code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
        message: "An unexpected server error occurred.",
      },
    },
    {
      status: 500,
      headers: {
        "Cache-Control": "no-store, private",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}
