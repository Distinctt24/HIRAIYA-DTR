import type { ApiErrorCode } from "@hiraiya/core";

const SENSITIVE_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /(private_key|client_secret|access_token|refresh_token|authorization)["']?\s*[:=]\s*["']?[^"'\s,}]+/gi,
];

/**
 * Redacts private keys, bearer tokens, and secret key-value pairs before
 * errors are logged or surfaced by the data layer.
 */
export function redactSensitiveText(input: string): string {
  let output = input;
  for (const pattern of SENSITIVE_PATTERNS) {
    output = output.replace(pattern, "[REDACTED]");
  }
  return output;
}

export class SheetsDataError extends Error {
  public readonly code: ApiErrorCode;
  public readonly statusCode: number;
  public readonly retryable: boolean;
  public readonly details?: Record<string, unknown>;

  constructor(params: {
    code: ApiErrorCode;
    message: string;
    statusCode?: number;
    retryable?: boolean;
    details?: Record<string, unknown>;
  }) {
    super(redactSensitiveText(params.message));
    this.name = "SheetsDataError";
    this.code = params.code;
    this.statusCode = params.statusCode ?? 500;
    this.retryable = params.retryable ?? false;
    this.details = params.details;
  }
}
