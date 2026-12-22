import { API_ERROR_CODES } from "@hiraiya/core";
import { SheetsDataError } from "@/lib/sheets/errors";

export const CSRF_HEADER_NAME = "x-requested-with";
export const CSRF_HEADER_VALUE = "hiraiya-web";

/**
 * Enforces CSRF protection for cookie-authenticated state-changing browser requests.
 *
 * Defense-in-depth layers:
 * 1. `SameSite=Lax` session cookie.
 * 2. Strict `Origin` header match against trusted `APP_BASE_URL` origin (falls back
 *    to `Referer` origin only when `Origin` is absent, rejecting missing/malformed both).
 * 3. Required custom header (`X-Requested-With: hiraiya-web`) which triggers CORS
 *    preflight on cross-origin requests and cannot be sent by simple HTML forms.
 */
export function assertValidCsrfRequest(
  request: Request,
  trustedOriginOrOrigins: string | readonly string[],
): void {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return;
  }

  const customHeader = request.headers.get(CSRF_HEADER_NAME);
  if (customHeader !== CSRF_HEADER_VALUE) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.FORBIDDEN,
      message: "Missing or invalid CSRF protection header.",
      statusCode: 403,
    });
  }

  const originHeader = request.headers.get("origin");
  const refererHeader = request.headers.get("referer");

  let requestOrigin: string | null = null;
  if (originHeader) {
    try {
      requestOrigin = new URL(originHeader).origin;
    } catch {
      requestOrigin = null;
    }
  } else if (refererHeader) {
    try {
      requestOrigin = new URL(refererHeader).origin;
    } catch {
      requestOrigin = null;
    }
  }

  const allowedOrigins =
    typeof trustedOriginOrOrigins === "string" ? [trustedOriginOrOrigins] : trustedOriginOrOrigins;

  if (!requestOrigin || !allowedOrigins.includes(requestOrigin)) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.FORBIDDEN,
      message: "Request origin is missing or not authorized.",
      statusCode: 403,
    });
  }
}
