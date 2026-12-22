import crypto from "node:crypto";
import { SignJWT, jwtVerify } from "jose";

export const SESSION_COOKIE_NAME = "hiraiya_session";
export const OAUTH_STATE_COOKIE_NAME = "hiraiya_oauth_state";
export const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60; // 8 hours
export const OAUTH_STATE_MAX_AGE_SECONDS = 10 * 60; // 10 minutes

const JWT_ISSUER = "hiraiya-dtr";
const SESSION_AUDIENCE = "hiraiya-web";
const OAUTH_STATE_AUDIENCE = "hiraiya-oauth-state";

/**
 * Minimal identity-only session claims.
 * Role, account status, canEditAttendance, and supervisor assignments are NEVER
 * trusted from the cookie alone; they are revalidated server-side on every request.
 */
export interface SessionTokenPayload {
  readonly sub: string; // internId
  readonly discordUserId: string;
  /** Optional presentation-only Discord display name (never used for authorization). */
  readonly displayName?: string;
}

export interface OAuthStatePayload {
  readonly state: string;
  readonly codeVerifier: string;
  readonly redirectTo: string;
}

function encodeSecret(secret: string): Uint8Array {
  return new TextEncoder().encode(secret);
}

export async function signSessionToken(
  payload: SessionTokenPayload,
  secret: string,
  nowSeconds?: number,
): Promise<string> {
  const iat = nowSeconds ?? Math.floor(Date.now() / 1000);
  const claims: Record<string, string> = { discordUserId: payload.discordUserId };
  if (payload.displayName && payload.displayName.trim().length > 0) {
    claims.displayName = payload.displayName.trim().slice(0, 64);
  }
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(JWT_ISSUER)
    .setAudience(SESSION_AUDIENCE)
    .setSubject(payload.sub)
    .setIssuedAt(iat)
    .setExpirationTime(iat + SESSION_MAX_AGE_SECONDS)
    .sign(encodeSecret(secret));
}

export async function verifySessionToken(
  token: string,
  secret: string,
  nowDate?: Date,
): Promise<SessionTokenPayload | null> {
  try {
    const { payload } = await jwtVerify(token, encodeSecret(secret), {
      issuer: JWT_ISSUER,
      audience: SESSION_AUDIENCE,
      algorithms: ["HS256"],
      currentDate: nowDate,
    });
    if (typeof payload.sub !== "string" || typeof payload.discordUserId !== "string") {
      return null;
    }
    const displayName =
      typeof payload.displayName === "string" && payload.displayName.trim().length > 0
        ? payload.displayName.trim().slice(0, 64)
        : undefined;
    return { sub: payload.sub, discordUserId: payload.discordUserId, displayName };
  } catch {
    return null;
  }
}

export async function signOAuthStateToken(
  payload: OAuthStatePayload,
  secret: string,
  nowSeconds?: number,
): Promise<string> {
  const iat = nowSeconds ?? Math.floor(Date.now() / 1000);
  return new SignJWT({
    state: payload.state,
    codeVerifier: payload.codeVerifier,
    redirectTo: payload.redirectTo,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(JWT_ISSUER)
    .setAudience(OAUTH_STATE_AUDIENCE)
    .setIssuedAt(iat)
    .setExpirationTime(iat + OAUTH_STATE_MAX_AGE_SECONDS)
    .sign(encodeSecret(secret));
}

export async function verifyOAuthStateToken(
  token: string,
  secret: string,
  nowDate?: Date,
): Promise<OAuthStatePayload | null> {
  try {
    const { payload } = await jwtVerify(token, encodeSecret(secret), {
      issuer: JWT_ISSUER,
      audience: OAUTH_STATE_AUDIENCE,
      algorithms: ["HS256"],
      currentDate: nowDate,
    });
    if (
      typeof payload.state !== "string" ||
      typeof payload.codeVerifier !== "string" ||
      typeof payload.redirectTo !== "string"
    ) {
      return null;
    }
    return {
      state: payload.state,
      codeVerifier: payload.codeVerifier,
      redirectTo: payload.redirectTo,
    };
  } catch {
    return null;
  }
}

export function buildCookieOptions(params: {
  maxAge: number;
  secure: boolean;
}) {
  return {
    httpOnly: true,
    secure: params.secure,
    sameSite: "lax" as const,
    path: "/",
    maxAge: params.maxAge,
  };
}

export interface OAuthStateNonceStoreLike {
  consumeOnce(state: string, nowMs?: number): boolean | Promise<boolean>;
}

/**
 * Single-use OAuth state consumption tracker preventing replay of an already-used
 * state cookie within its 10-minute lifetime (single-instance MVP store).
 */
export class OAuthStateNonceStore implements OAuthStateNonceStoreLike {
  private readonly consumed = new Map<string, number>();

  public consumeOnce(state: string, nowMs = Date.now()): boolean {
    this.prune(nowMs);
    if (this.consumed.has(state)) {
      return false;
    }
    this.consumed.set(state, nowMs + OAUTH_STATE_MAX_AGE_SECONDS * 1000);
    return true;
  }

  private prune(nowMs: number): void {
    for (const [k, exp] of this.consumed.entries()) {
      if (exp <= nowMs) this.consumed.delete(k);
    }
  }
}

export function generateSecureRandomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function computePkceChallenge(codeVerifier: string): string {
  return crypto.createHash("sha256").update(codeVerifier).digest("base64url");
}

export function constantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}
