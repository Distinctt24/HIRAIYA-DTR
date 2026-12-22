import { API_ERROR_CODES, type UserRole } from "@hiraiya/core";
import { SheetsDataError } from "@/lib/sheets/errors";
import type { AuthConfig } from "./config";
import { defaultHomeRouteForRole } from "./rbac";
import { computePkceChallenge } from "./session";

export interface DiscordUserIdentity {
  readonly id: string;
  readonly username: string;
  readonly isBot?: boolean;
  readonly globalName?: string | null;
  readonly guildNickname?: string | null;
  readonly guildRoleIds?: readonly string[];
  readonly inApprovedGuild?: boolean | null;
}

/**
 * Strips ASCII control characters and Unicode bidi override characters from
 * untrusted Discord nicknames/usernames before safe text rendering.
 */
export function sanitizeDiscordDisplayName(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length === 0) return null;
  return cleaned.slice(0, 64);
}

/**
 * Resolves the dashboard display name using the approved HIRAIYA priority:
 * 1. HIRAIYA Discord guild nickname
 * 2. Discord global display name
 * 3. Discord username
 * 4. Registered profile full name fallback
 *
 * Presentation-only: NEVER used as an authorization key and NEVER overwrites
 * official DTR registered full names.
 */
export function resolveDiscordDisplayName(
  identity: Pick<DiscordUserIdentity, "guildNickname" | "globalName" | "username">,
  fallbackFullName: string,
): string {
  return (
    sanitizeDiscordDisplayName(identity.guildNickname) ??
    sanitizeDiscordDisplayName(identity.globalName) ??
    sanitizeDiscordDisplayName(identity.username) ??
    fallbackFullName
  );
}

export interface DiscordOAuthClient {
  buildAuthorizeUrl(params: {
    state: string;
    codeVerifier: string;
  }): string;
  exchangeCodeForUser(params: {
    code: string;
    codeVerifier: string;
  }): Promise<DiscordUserIdentity>;
}

const ALLOWED_REDIRECT_ROOTS = ["/intern", "/supervisor", "/admin", "/dtr"] as const;

function matchesSegmentPrefix(path: string, root: string): boolean {
  if (path === root) return true;
  if (path.startsWith(`${root}/`)) return true;
  if (path.startsWith(`${root}?`)) return true;
  return false;
}

/**
 * Strict open-redirect allowlist validator.
 * Rejects protocol-relative URLs (//evil.com), external origins, backslashes,
 * control characters, executable schemes, and prefix-confusion paths (/intern-evil).
 */
export function validateRedirectPath(candidate: string | null | undefined): string {
  if (!candidate || typeof candidate !== "string") return "/";
  const trimmed = candidate.trim();
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    trimmed.includes("@") ||
    /[\u0000-\u001F\u007F]/.test(trimmed)
  ) {
    return "/";
  }
  if (trimmed === "/") return "/";
  const isAllowed = ALLOWED_REDIRECT_ROOTS.some((root) => matchesSegmentPrefix(trimmed, root));
  return isAllowed ? trimmed : "/";
}

/**
 * Resolves a validated redirect path against the authenticated user's authoritative role.
 * Falls back to `defaultHomeRouteForRole(role)` when the path is `/` or targets a role
 * namespace the user is not authorized to access.
 */
export function resolveAuthorizedRedirectPath(
  candidate: string | null | undefined,
  role: UserRole,
): string {
  const safePath = validateRedirectPath(candidate);
  const roleHome = defaultHomeRouteForRole(role);
  if (safePath === "/") return roleHome;

  if (matchesSegmentPrefix(safePath, "/dtr")) {
    return safePath;
  }
  if (role === "INTERN" && matchesSegmentPrefix(safePath, "/intern")) {
    return safePath;
  }
  if (role === "SUPERVISOR" && matchesSegmentPrefix(safePath, "/supervisor")) {
    return safePath;
  }
  if (role === "ADMIN" && matchesSegmentPrefix(safePath, "/admin")) {
    return safePath;
  }
  return roleHome;
}

/**
 * Production Discord OAuth2 client using minimum required scope (`identify`)
 * and PKCE (S256) in addition to confidential client_secret exchange.
 * Discord access/refresh tokens are discarded immediately after fetching user ID
 * and are never logged or sent to the browser.
 */
export class FetchDiscordOAuthClient implements DiscordOAuthClient {
  constructor(private readonly config: AuthConfig) {}

  public buildAuthorizeUrl(params: { state: string; codeVerifier: string }): string {
    const scope = this.config.discordGuildId ? "identify guilds.members.read" : "identify";
    const url = new URL("https://discord.com/oauth2/authorize");
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", this.config.discordClientId);
    url.searchParams.set("redirect_uri", this.config.discordRedirectUri);
    url.searchParams.set("scope", scope);
    url.searchParams.set("state", params.state);
    url.searchParams.set("code_challenge", computePkceChallenge(params.codeVerifier));
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("prompt", "none");
    return url.toString();
  }

  public async exchangeCodeForUser(params: {
    code: string;
    codeVerifier: string;
  }): Promise<DiscordUserIdentity> {
    const body = new URLSearchParams({
      client_id: this.config.discordClientId,
      client_secret: this.config.discordClientSecret,
      grant_type: "authorization_code",
      code: params.code,
      redirect_uri: this.config.discordRedirectUri,
      code_verifier: params.codeVerifier,
    });

    const tokenRes = await fetch("https://discord.com/api/v10/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: AbortSignal.timeout(10000),
    });

    if (!tokenRes.ok) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.UNAUTHORIZED,
        message: "Discord OAuth2 code exchange failed.",
        statusCode: 401,
      });
    }

    const tokenJson = (await tokenRes.json()) as { access_token?: unknown };
    if (typeof tokenJson.access_token !== "string" || !tokenJson.access_token) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.UNAUTHORIZED,
        message: "Discord OAuth2 token response was invalid.",
        statusCode: 401,
      });
    }

    const userRes = await fetch("https://discord.com/api/v10/users/@me", {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      signal: AbortSignal.timeout(10000),
    });

    if (!userRes.ok) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.UNAUTHORIZED,
        message: "Failed to retrieve Discord identity.",
        statusCode: 401,
      });
    }

    const userJson = (await userRes.json()) as {
      id?: unknown;
      username?: unknown;
      global_name?: unknown;
      bot?: unknown;
    };
    if (typeof userJson.id !== "string" || !userJson.id) {
      throw new SheetsDataError({
        code: API_ERROR_CODES.UNAUTHORIZED,
        message: "Discord identity payload was missing user ID.",
        statusCode: 401,
      });
    }

    const username = typeof userJson.username === "string" ? userJson.username : "discord-user";
    const globalName = typeof userJson.global_name === "string" ? userJson.global_name : null;
    const isBot = userJson.bot === true;

    let guildNickname: string | null = null;
    let guildRoleIds: string[] | undefined;
    let inApprovedGuild: boolean | null = null;

    if (this.config.discordGuildId) {
      try {
        const memberRes = await fetch(
          `https://discord.com/api/v10/users/@me/guilds/${encodeURIComponent(this.config.discordGuildId)}/member`,
          {
            headers: { Authorization: `Bearer ${tokenJson.access_token}` },
            signal: AbortSignal.timeout(10000),
          },
        );
        if (memberRes.ok) {
          const memberJson = (await memberRes.json()) as { nick?: unknown; roles?: unknown };
          inApprovedGuild = true;
          guildNickname = typeof memberJson.nick === "string" ? memberJson.nick : null;
          guildRoleIds = Array.isArray(memberJson.roles)
            ? memberJson.roles.filter((r): r is string => typeof r === "string")
            : [];
        } else if (memberRes.status === 404) {
          inApprovedGuild = false;
        }
      } catch {
        // Non-fatal fallback: guild member endpoint outage falls back to globalName/username.
        inApprovedGuild = null;
      }
    }

    return {
      id: userJson.id,
      username,
      isBot,
      globalName,
      guildNickname,
      guildRoleIds,
      inApprovedGuild,
    };
  }
}
