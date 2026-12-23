import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

/**
 * Explicitly authorized HTTPS origins allowed to receive the optional
 * `x-vercel-protection-bypass` automation header. Never sends the bypass
 * credential to arbitrary HTTPS hosts or unsafe HTTP destinations.
 */
export const AUTHORIZED_VERCEL_BYPASS_ORIGINS = [
  "https://hiraiya-dtr-staging.vercel.app",
] as const;

const OptionalBypassSecretSchema = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z
    .string()
    .trim()
    .min(16, "VERCEL_AUTOMATION_BYPASS_SECRET must be at least 16 chars when provided")
    .refine(
      (v) => !/[\r\n\s]/.test(v),
      "VERCEL_AUTOMATION_BYPASS_SECRET must not contain whitespace or newlines",
    )
    .optional(),
);

export const BotEnvSchema = z.object({
  DISCORD_APPLICATION_ID: z.string().min(1, "DISCORD_APPLICATION_ID is required"),
  DISCORD_BOT_TOKEN: z.string().min(1, "DISCORD_BOT_TOKEN is required"),
  DISCORD_GUILD_ID: z.string().min(1, "DISCORD_GUILD_ID is required"),
  DISCORD_ATTENDANCE_CHANNEL_ID: z.string().min(1, "DISCORD_ATTENDANCE_CHANNEL_ID is required"),
  DISCORD_APPROVAL_CHANNEL_ID: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().min(1).optional(),
  ),
  BOT_SHARED_API_BASE_URL: z.string().url("BOT_SHARED_API_BASE_URL must be a valid URL"),
  BOT_API_SHARED_SECRET: z.string().min(32, "BOT_API_SHARED_SECRET must be at least 32 chars"),
  VERCEL_AUTOMATION_BYPASS_SECRET: OptionalBypassSecretSchema,
  BOT_API_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(15000),
  BOT_API_MAX_RETRIES: z.coerce.number().int().min(0).max(4).default(2),
  APP_BASE_URL: z.string().url("APP_BASE_URL must be a valid URL"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type BotEnv = z.infer<typeof BotEnvSchema>;

export function assertValidBotApiBaseUrl(
  baseUrl: string,
  vercelProtectionBypassSecret?: string,
): string {
  let parsed: URL;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw new Error("Invalid BOT_SHARED_API_BASE_URL: must be a valid http or https origin.");
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Invalid BOT_SHARED_API_BASE_URL: protocol must be http or https.");
  }
  if (
    parsed.username !== "" ||
    parsed.password !== "" ||
    (parsed.pathname !== "/" && parsed.pathname !== "") ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    throw new Error(
      "Invalid BOT_SHARED_API_BASE_URL: must be a bare origin without credentials, path, query, or fragment.",
    );
  }

  const normalizedOrigin = parsed.origin;
  const hasBypass = typeof vercelProtectionBypassSecret === "string" && vercelProtectionBypassSecret.trim().length > 0;
  if (hasBypass) {
    if (parsed.protocol !== "https:") {
      throw new Error(
        "VERCEL_AUTOMATION_BYPASS_SECRET cannot be used with non-HTTPS BOT_SHARED_API_BASE_URL destinations.",
      );
    }
    const isAuthorized = (AUTHORIZED_VERCEL_BYPASS_ORIGINS as readonly string[]).includes(
      normalizedOrigin,
    );
    if (!isAuthorized) {
      throw new Error(
        "VERCEL_AUTOMATION_BYPASS_SECRET is restricted to explicitly authorized HTTPS staging origins.",
      );
    }
  }

  return normalizedOrigin;
}

/**
 * Explicitly loads `apps/bot/.env` for standalone Node.js/tsx bot startup and
 * panel-deployment CLI execution without overwriting shell-provided overrides.
 */
export function loadBotEnvFile(cwd = process.cwd()): {
  envFilePath: string;
  loaded: boolean;
  loadedKeysCount: number;
} {
  const candidates = [
    path.resolve(cwd, ".env"),
    path.resolve(cwd, "apps", "bot", ".env"),
  ];
  const envFilePath = candidates.find((p) => fs.existsSync(p));
  if (!envFilePath) {
    return { envFilePath: candidates[0]!, loaded: false, loadedKeysCount: 0 };
  }

  const content = fs.readFileSync(envFilePath, "utf8");
  let loadedKeysCount = 0;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;

    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (process.env[key] === undefined) {
      process.env[key] = value;
      loadedKeysCount += 1;
    }
  }

  return { envFilePath, loaded: true, loadedKeysCount };
}

export function parseBotEnv(env: Record<string, string | undefined> = process.env): BotEnv {
  const parsed = BotEnvSchema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
    throw new Error(`Invalid Discord bot configuration (${fields}). Check environment variables.`);
  }
  const normalizedBaseUrl = assertValidBotApiBaseUrl(
    parsed.data.BOT_SHARED_API_BASE_URL,
    parsed.data.VERCEL_AUTOMATION_BYPASS_SECRET,
  );
  return {
    ...parsed.data,
    BOT_SHARED_API_BASE_URL: normalizedBaseUrl,
  };
}

/**
 * Redacts bot tokens, HMAC secrets, Vercel automation bypass secrets, and
 * authorization headers from log strings.
 */
export function redactBotSecrets(message: string, secrets: readonly (string | undefined)[] = []): string {
  let out = message
    .replace(/Bot\s+[A-Za-z0-9._-]+/gi, "Bot [REDACTED]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/(x-vercel-protection-bypass\s*[:=]\s*)[^\s,;'"&]+/gi, "$1[REDACTED]");
  for (const secret of secrets) {
    if (secret && secret.length >= 8) {
      out = out.split(secret).join("[REDACTED]");
    }
  }
  return out;
}
