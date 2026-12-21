import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

export const BotEnvSchema = z.object({
  DISCORD_APPLICATION_ID: z.string().min(1, "DISCORD_APPLICATION_ID is required"),
  DISCORD_BOT_TOKEN: z.string().min(1, "DISCORD_BOT_TOKEN is required"),
  DISCORD_GUILD_ID: z.string().min(1, "DISCORD_GUILD_ID is required"),
  DISCORD_ATTENDANCE_CHANNEL_ID: z.string().min(1, "DISCORD_ATTENDANCE_CHANNEL_ID is required"),
  BOT_SHARED_API_BASE_URL: z.string().url("BOT_SHARED_API_BASE_URL must be a valid URL"),
  BOT_API_SHARED_SECRET: z.string().min(32, "BOT_API_SHARED_SECRET must be at least 32 chars"),
  BOT_API_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(8000),
  BOT_API_MAX_RETRIES: z.coerce.number().int().min(0).max(4).default(2),
  APP_BASE_URL: z.string().url("APP_BASE_URL must be a valid URL"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type BotEnv = z.infer<typeof BotEnvSchema>;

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
  return parsed.data;
}

/**
 * Redacts bot tokens, HMAC secrets, and authorization headers from log strings.
 */
export function redactBotSecrets(message: string, secrets: readonly string[] = []): string {
  let out = message
    .replace(/Bot\s+[A-Za-z0-9._-]+/gi, "Bot [REDACTED]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]");
  for (const secret of secrets) {
    if (secret && secret.length >= 8) {
      out = out.split(secret).join("[REDACTED]");
    }
  }
  return out;
}
