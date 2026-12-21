/**
 * Shared Versioned Bot-to-API Canonical Signing Protocol (`v1`).
 *
 * Pure, runtime-agnostic canonicalization used identically by both:
 *   - `apps/bot` (request signer)
 *   - `apps/web` (request verifier)
 *
 * Canonical string format (v1):
 *   v1
 *   <HTTP_METHOD_UPPER>
 *   <CANONICAL_PATHNAME>
 *   <CANONICAL_SORTED_QUERY>
 *   <TIMESTAMP_SEC>
 *   <NONCE>
 *   <IDEMPOTENCY_KEY_OR_EMPTY>
 *   <BODY_SHA256_HEX>
 *
 * Modifying ANY security-relevant field (version, method, path, query param,
 * timestamp, nonce, idempotency key, or body) invalidates the HMAC signature.
 */

export const BOT_SIGNATURE_VERSION = "v1" as const;

export const BOT_AUTH_HEADERS = {
  VERSION: "x-bot-signature-version",
  TIMESTAMP: "x-bot-timestamp",
  NONCE: "x-bot-nonce",
  SIGNATURE: "x-bot-signature",
  IDEMPOTENCY_KEY: "x-idempotency-key",
} as const;

export interface CanonicalBotSigningInput {
  readonly version?: string;
  readonly method: string;
  readonly pathname: string;
  readonly search?: string;
  readonly timestamp: string;
  readonly nonce: string;
  readonly idempotencyKey?: string | null;
  readonly bodySha256Hex: string;
}

/**
 * Normalizes query parameters into a deterministic, RFC-3986 encoded string:
 * - Empty query -> ""
 * - Parses repeated parameters and sorts stably by (key, value)
 */
export function canonicalizeQueryString(search?: string): string {
  if (!search) return "";
  const trimmed = search.startsWith("?") ? search.slice(1) : search;
  if (!trimmed) return "";

  const params = new URLSearchParams(trimmed);
  const pairs: [string, string][] = [];
  params.forEach((value, key) => {
    pairs.push([key, value]);
  });

  pairs.sort((a, b) => {
    if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
    if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
    return 0;
  });

  return pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
}

export function buildCanonicalBotSigningStringV1(input: CanonicalBotSigningInput): string {
  const version = input.version ?? BOT_SIGNATURE_VERSION;
  const method = input.method.trim().toUpperCase();
  const pathname = input.pathname.startsWith("/") ? input.pathname : `/${input.pathname}`;
  const canonicalQuery = canonicalizeQueryString(input.search);
  const idempotencyKey = (input.idempotencyKey ?? "").trim();

  return [
    version,
    method,
    pathname,
    canonicalQuery,
    input.timestamp.trim(),
    input.nonce.trim(),
    idempotencyKey,
    input.bodySha256Hex.trim().toLowerCase(),
  ].join("\n");
}
