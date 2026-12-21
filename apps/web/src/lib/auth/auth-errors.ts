/**
 * Allowlisted, non-sensitive browser authentication error identifiers.
 *
 * Raw Discord errors, OAuth2 codes, state tokens, stack traces, and internal
 * account status details are NEVER reflected into URLs or rendered in the UI.
 */
export const AUTH_ERROR_CODES = [
  "oauth_cancelled",
  "oauth_expired",
  "session_expired",
  "oauth_failed",
  "service_unavailable",
] as const;

export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[number];

export interface AuthErrorPresentation {
  readonly code: AuthErrorCode;
  readonly title: string;
  readonly message: string;
  readonly variant: "warning" | "danger" | "info";
}

const AUTH_ERROR_MAP: Record<AuthErrorCode, AuthErrorPresentation> = {
  oauth_cancelled: {
    code: "oauth_cancelled",
    title: "Sign-in cancelled",
    message: "Sign-in was cancelled. Please try again.",
    variant: "info",
  },
  oauth_expired: {
    code: "oauth_expired",
    title: "Sign-in request expired",
    message: "Your sign-in request has expired. Please try again.",
    variant: "warning",
  },
  session_expired: {
    code: "session_expired",
    title: "Session expired",
    message: "Your session has expired. Please sign in again.",
    variant: "warning",
  },
  oauth_failed: {
    code: "oauth_failed",
    title: "Sign-in could not be completed",
    message: "We couldn't complete your sign-in. Please try again.",
    variant: "danger",
  },
  service_unavailable: {
    code: "service_unavailable",
    title: "Service temporarily unavailable",
    message: "Attendance records are temporarily unavailable. Please try again shortly.",
    variant: "warning",
  },
};

const ALLOWED_SET: ReadonlySet<string> = new Set(AUTH_ERROR_CODES);

export function parseAuthErrorCode(raw: string | null | undefined): AuthErrorCode | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return ALLOWED_SET.has(trimmed) ? (trimmed as AuthErrorCode) : null;
}

export function getAuthErrorPresentation(
  raw: string | null | undefined,
): AuthErrorPresentation | null {
  const code = parseAuthErrorCode(raw);
  return code ? AUTH_ERROR_MAP[code] : null;
}
