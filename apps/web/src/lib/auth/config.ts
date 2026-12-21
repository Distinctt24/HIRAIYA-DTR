import { z } from "zod";
import { API_ERROR_CODES } from "@hiraiya/core";
import { SheetsDataError } from "@/lib/sheets/errors";

const AuthEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_BASE_URL: z.string().url().default("http://localhost:3000"),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
  BOT_API_SHARED_SECRET: z.string().min(32, "BOT_API_SHARED_SECRET must be at least 32 characters"),
  DISCORD_CLIENT_ID: z.string().min(1, "DISCORD_CLIENT_ID is required"),
  DISCORD_CLIENT_SECRET: z.string().min(1, "DISCORD_CLIENT_SECRET is required"),
  DISCORD_REDIRECT_URI: z.string().url("DISCORD_REDIRECT_URI must be a valid URL"),
  TRUSTED_PROXY_COUNT: z.coerce.number().int().min(0).max(5).default(0),
});

export interface AuthConfig {
  readonly nodeEnv: "development" | "test" | "production";
  readonly appBaseUrl: string;
  readonly appOrigin: string;
  readonly sessionSecret: string;
  readonly botApiSharedSecret: string;
  readonly discordClientId: string;
  readonly discordClientSecret: string;
  readonly discordRedirectUri: string;
  readonly trustedProxyCount: number;
  readonly secureCookies: boolean;
}

export function parseAuthConfig(
  env: Record<string, string | undefined> = process.env,
): AuthConfig {
  const parsed = AuthEnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new SheetsDataError({
      code: API_ERROR_CODES.STORAGE_UNAVAILABLE,
      message: "Authentication server configuration is incomplete or invalid.",
      statusCode: 500,
      details: { issues: parsed.error.issues.map((i) => i.path.join(".")) },
    });
  }

  const origin = new URL(parsed.data.APP_BASE_URL).origin;
  return {
    nodeEnv: parsed.data.NODE_ENV,
    appBaseUrl: parsed.data.APP_BASE_URL.replace(/\/+$/, ""),
    appOrigin: origin,
    sessionSecret: parsed.data.SESSION_SECRET,
    botApiSharedSecret: parsed.data.BOT_API_SHARED_SECRET,
    discordClientId: parsed.data.DISCORD_CLIENT_ID,
    discordClientSecret: parsed.data.DISCORD_CLIENT_SECRET,
    discordRedirectUri: parsed.data.DISCORD_REDIRECT_URI,
    trustedProxyCount: parsed.data.TRUSTED_PROXY_COUNT,
    secureCookies: parsed.data.NODE_ENV === "production",
  };
}
