import { z } from "zod";
import { API_ERROR_CODES } from "@hiraiya/core";
import { SheetsDataError } from "@/lib/sheets/errors";

export const DISCORD_CALLBACK_PATHNAME = "/api/auth/discord/callback";

const AuthEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_BASE_URL: z.string().url().default("http://localhost:3000"),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
  BOT_API_SHARED_SECRET: z.string().min(32, "BOT_API_SHARED_SECRET must be at least 32 characters"),
  DISCORD_CLIENT_ID: z.string().min(1, "DISCORD_CLIENT_ID is required"),
  DISCORD_CLIENT_SECRET: z.string().min(1, "DISCORD_CLIENT_SECRET is required"),
  DISCORD_REDIRECT_URI: z.string().url("DISCORD_REDIRECT_URI must be a valid URL"),
  DISCORD_GUILD_ID: z.string().trim().optional(),
  DISCORD_INTERN_ROLE_IDS: z.string().trim().optional(),
  TRUSTED_PROXY_COUNT: z.coerce.number().int().min(0).max(5).default(0),
  CSRF_LOCAL_PROXY_ORIGIN: z.string().trim().optional(),
});

const SNOWFLAKE_REGEX = /^\d{17,20}$/;

export interface AuthConfig {
  readonly nodeEnv: "development" | "test" | "production";
  readonly appBaseUrl: string;
  readonly appOrigin: string;
  readonly trustedCsrfOrigins: readonly string[];
  readonly sessionSecret: string;
  readonly botApiSharedSecret: string;
  readonly discordClientId: string;
  readonly discordClientSecret: string;
  readonly discordRedirectUri: string;
  readonly discordGuildId: string | null;
  readonly discordInternRoleIds: readonly string[];
  readonly trustedProxyCount: number;
  readonly secureCookies: boolean;
}

function isHttpOrHttps(protocol: string): boolean {
  return protocol === "http:" || protocol === "https:";
}

function failAuthConfig(message: string, issues: string[]): never {
  throw new SheetsDataError({
    code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
    message,
    statusCode: 500,
    details: { issues },
  });
}

export function parseAuthConfig(
  env: Record<string, string | undefined> = process.env,
): AuthConfig {
  const parsed = AuthEnvSchema.safeParse(env);
  if (!parsed.success) {
    failAuthConfig(
      "Authentication server configuration is incomplete or invalid.",
      parsed.error.issues.map((i) => i.path.join(".")),
    );
  }

  const appUrl = new URL(parsed.data.APP_BASE_URL);
  if (!isHttpOrHttps(appUrl.protocol)) {
    failAuthConfig("APP_BASE_URL must use http or https scheme.", ["APP_BASE_URL.protocol"]);
  }
  if (
    appUrl.username !== "" ||
    appUrl.password !== "" ||
    (appUrl.pathname !== "/" && appUrl.pathname !== "") ||
    appUrl.search !== "" ||
    appUrl.hash !== ""
  ) {
    failAuthConfig(
      "APP_BASE_URL must be a bare origin without credentials, subpath, query, or fragment.",
      ["APP_BASE_URL.components"],
    );
  }

  const redirectUrl = new URL(parsed.data.DISCORD_REDIRECT_URI);
  if (!isHttpOrHttps(redirectUrl.protocol)) {
    failAuthConfig("DISCORD_REDIRECT_URI must use http or https scheme.", [
      "DISCORD_REDIRECT_URI.protocol",
    ]);
  }
  if (
    redirectUrl.username !== "" ||
    redirectUrl.password !== "" ||
    redirectUrl.search !== "" ||
    redirectUrl.hash !== ""
  ) {
    failAuthConfig(
      "DISCORD_REDIRECT_URI must not include credentials, query parameters, or fragments.",
      ["DISCORD_REDIRECT_URI.components"],
    );
  }
  if (redirectUrl.origin !== appUrl.origin) {
    failAuthConfig("DISCORD_REDIRECT_URI origin must match APP_BASE_URL origin.", [
      "DISCORD_REDIRECT_URI.origin",
    ]);
  }
  if (redirectUrl.pathname !== DISCORD_CALLBACK_PATHNAME) {
    failAuthConfig(`DISCORD_REDIRECT_URI pathname must be ${DISCORD_CALLBACK_PATHNAME}.`, [
      "DISCORD_REDIRECT_URI.pathname",
    ]);
  }

  const trustedCsrfOrigins: string[] = [appUrl.origin];
  const rawLocalProxyOrigin = parsed.data.CSRF_LOCAL_PROXY_ORIGIN?.trim() ?? "";
  if (rawLocalProxyOrigin.length > 0) {
    const isProductionDeployment =
      env.HIRAIYA_ENVIRONMENT === "production" ||
      env.HIRAIYA_OFFICIAL_PRODUCTION_REPORTING === "APPROVED";
    if (isProductionDeployment) {
      failAuthConfig("CSRF_LOCAL_PROXY_ORIGIN is not permitted in production.", [
        "CSRF_LOCAL_PROXY_ORIGIN.production",
      ]);
    }
    let proxyUrl: URL;
    try {
      proxyUrl = new URL(rawLocalProxyOrigin);
    } catch {
      failAuthConfig("CSRF_LOCAL_PROXY_ORIGIN must be a valid loopback origin.", [
        "CSRF_LOCAL_PROXY_ORIGIN.url",
      ]);
    }
    const isLoopback =
      proxyUrl.protocol === "http:" &&
      (proxyUrl.hostname === "localhost" || proxyUrl.hostname === "127.0.0.1");
    if (
      !isLoopback ||
      proxyUrl.username !== "" ||
      proxyUrl.password !== "" ||
      (proxyUrl.pathname !== "/" && proxyUrl.pathname !== "") ||
      proxyUrl.search !== "" ||
      proxyUrl.hash !== ""
    ) {
      failAuthConfig(
        "CSRF_LOCAL_PROXY_ORIGIN must be a bare http://localhost or http://127.0.0.1 origin.",
        ["CSRF_LOCAL_PROXY_ORIGIN.loopback"],
      );
    }
    if (!trustedCsrfOrigins.includes(proxyUrl.origin)) {
      trustedCsrfOrigins.push(proxyUrl.origin);
    }
  }

  const rawGuildId = parsed.data.DISCORD_GUILD_ID?.trim() ?? "";
  if (rawGuildId.length > 0 && !SNOWFLAKE_REGEX.test(rawGuildId)) {
    failAuthConfig("DISCORD_GUILD_ID must be a valid Discord snowflake ID.", [
      "DISCORD_GUILD_ID.format",
    ]);
  }
  const discordGuildId = rawGuildId.length > 0 ? rawGuildId : null;

  const rawRoleIds = parsed.data.DISCORD_INTERN_ROLE_IDS?.trim() ?? "";
  const discordInternRoleIds =
    rawRoleIds.length > 0
      ? rawRoleIds
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  if (discordInternRoleIds.some((id) => !SNOWFLAKE_REGEX.test(id))) {
    failAuthConfig("DISCORD_INTERN_ROLE_IDS must contain valid Discord snowflake IDs.", [
      "DISCORD_INTERN_ROLE_IDS.format",
    ]);
  }

  return {
    nodeEnv: parsed.data.NODE_ENV,
    appBaseUrl: appUrl.origin,
    appOrigin: appUrl.origin,
    trustedCsrfOrigins,
    sessionSecret: parsed.data.SESSION_SECRET,
    botApiSharedSecret: parsed.data.BOT_API_SHARED_SECRET,
    discordClientId: parsed.data.DISCORD_CLIENT_ID,
    discordClientSecret: parsed.data.DISCORD_CLIENT_SECRET,
    discordRedirectUri: `${redirectUrl.origin}${DISCORD_CALLBACK_PATHNAME}`,
    discordGuildId,
    discordInternRoleIds,
    trustedProxyCount: parsed.data.TRUSTED_PROXY_COUNT,
    secureCookies: parsed.data.NODE_ENV === "production" || appUrl.protocol === "https:",
  };
}
